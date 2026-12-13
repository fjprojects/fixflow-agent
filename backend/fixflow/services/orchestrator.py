"""Agent orchestrator: RECEIVED -> ... -> AWAITING_APPROVAL, then (only
after explicit human approval) EXECUTING -> VERIFYING -> COMPLETED.

Design rules enforced here:
* Gemini output is validated. It may *select* tools (from the registry
  allowlist, in its chosen order) and word the plan/draft, but category
  ceilings, priority, technician, SLA and all IDs come from deterministic
  backend data. Selected tool arguments are validated and canonicalised
  server-side; Gemini-supplied technicians/emails/IDs are never used.
* Read-only tools run before approval; no work order is persisted and no
  email is sent before approval.
* A run is only marked COMPLETED after re-reading the work order from
  the DB and passing *every* verification check. A failed email check
  leaves the run FAILED (partial failure) with the work order preserved
  and a notification-only retry available.
* Approval/rejection state is re-checked inside the DB transaction after
  the row lock, so concurrent approvals cannot double-execute.
"""

import logging

from django.db import IntegrityError, connection, transaction
from django.utils import timezone

from ..enums import (
    AgentState,
    EmailDispatchStatus,
    MaintenanceCategory,
    PriorityLevel,
    PRIORITY_ORDER,
    SLA_BY_PRIORITY,
    StepStatus,
)
from ..models import (
    AgentRun,
    Approval,
    Complaint,
    EmailDelivery,
    IdempotencyRecord,
    ToolExecution,
    WorkOrder,
)
from ..exceptions import ApiConflict, ApiDuplicate
from .clients import ExternalServiceError, GeminiPlanner, ResendClient
from .roster import classify_complaint, email_domain_allowed, extract_equipment, sla_for
from .tools import TOOL_REGISTRY, execute_tool

logger = logging.getLogger("fixflow.agent")


def now_iso():
    return timezone.now().strftime("%Y-%m-%dT%H:%M:%SZ")

DEFAULT_PLAN_STEPS = [
    {
        "title": "Classify facility hazard and zone",
        "rationale": "Determine category, priority and building zone from the complaint text.",
    },
    {
        "title": "Search existing complaints and check duplicates",
        "rationale": "Avoid dispatching a duplicate crew by searching prior complaints and open work orders.",
    },
    {
        "title": "Match on-call technician and SLA",
        "rationale": "Assign the department technician and SLA target for the classified priority.",
    },
    {
        "title": "Draft work order and notification email",
        "rationale": "Prepare the draft work order and email preview for human approval.",
    },
]


def _set_plan(run, steps, completed_up_to=-1):
    run.plan = [
        {
            "step_number": index + 1,
            "title": step["title"],
            "rationale": step["rationale"],
            "status": (
                StepStatus.COMPLETED.value
                if index <= completed_up_to
                else StepStatus.PENDING.value
            ),
        }
        for index, step in enumerate(steps)
    ]


def _mark_plan(run, completed_up_to):
    plan = list(run.plan or [])
    for index, step in enumerate(plan):
        step["status"] = (
            StepStatus.COMPLETED.value if index <= completed_up_to else StepStatus.PENDING.value
        )
    run.plan = plan


CANONICAL_TOOL_SEQUENCE = [
    "lookup_building_zone",
    "search_existing_complaints",
    "check_open_work_orders",
    "find_on_call_technician",
    "estimate_sla_priority",
]

# Tools whose evidence the draft needs; appended deterministically when a
# Gemini selection omits them (recorded in extracted["tool_selection"]).
REQUIRED_TOOLS = [
    "lookup_building_zone",
    "search_existing_complaints",
    "check_open_work_orders",
    "find_on_call_technician",
]

TOOL_STEP_INDEX = {
    "lookup_building_zone": 0,
    "search_existing_complaints": 1,
    "check_open_work_orders": 1,
    "find_on_call_technician": 2,
    "estimate_sla_priority": 2,
}


def _canonical_tool_args(name, *, complaint, run, category, priority):
    """Backend-owned arguments for a tool call. Gemini never supplies
    these values (building/room/category/priority/IDs), only the choice
    of tool and its order."""
    if name == "lookup_building_zone":
        return {"building": complaint.building, "room_or_zone": complaint.room_or_zone}
    if name == "search_existing_complaints":
        return {
            "building": complaint.building,
            "room_or_zone": complaint.room_or_zone,
            "exclude_complaint_id": str(complaint.id),
        }
    if name == "check_open_work_orders":
        return {
            "building": complaint.building,
            "room_or_zone": complaint.room_or_zone,
            "exclude_run_id": str(run.id),
        }
    if name == "find_on_call_technician":
        return {"category": category, "priority": priority}
    if name == "estimate_sla_priority":
        return {"priority": priority}
    raise ValueError(f"Unknown tool: {name!r}")


def _validate_tool_selection(selected):
    """Strictly validate a Gemini tool selection against the allowlist.

    Returns ordered, de-duplicated tool names. Raises ValueError on any
    invented tool, unexpected argument (e.g. a fabricated email/ID), or
    invalid enum value - the caller then falls back to the canonical
    sequence.
    """
    if not isinstance(selected, list) or not (1 <= len(selected) <= 6):
        raise ValueError("Gemini selected_tools must be a list of 1-6 entries")
    names = []
    for item in selected:
        if not isinstance(item, dict):
            raise ValueError("Gemini selected tool entry must be an object")
        name = item.get("tool_name")
        if name not in TOOL_REGISTRY:
            raise ValueError(f"Tool {name!r} is not in the allowlist")
        arguments = item.get("arguments") or {}
        if not isinstance(arguments, dict):
            raise ValueError(f"Tool {name} arguments must be an object")
        _func, allowed_args = TOOL_REGISTRY[name]
        unexpected = set(arguments) - allowed_args
        if unexpected:
            raise ValueError(
                f"Tool {name} got unexpected arguments: {sorted(unexpected)}"
            )
        for key, value in arguments.items():
            if not isinstance(value, str) or not value.strip():
                raise ValueError(f"Tool {name} argument {key!r} must be a non-empty string")
        if name == "find_on_call_technician":
            if "category" in arguments and arguments["category"] not in set(
                MaintenanceCategory.values
            ):
                raise ValueError("Invalid Gemini category argument")
            if "priority" in arguments and arguments["priority"] not in set(
                PriorityLevel.values
            ):
                raise ValueError("Invalid Gemini priority argument")
        if name not in names:
            names.append(name)
    return names


def _plan_tool_names(gemini_result):
    """Decide the tool sequence: Gemini's validated selection (plus any
    missing required tools appended) or the canonical fallback."""
    if not gemini_result or not gemini_result.get("selected_tools"):
        return list(CANONICAL_TOOL_SEQUENCE), "deterministic_fallback"
    try:
        names = _validate_tool_selection(gemini_result["selected_tools"])
    except ValueError as exc:
        logger.warning("gemini tool selection rejected: %s", exc)
        return list(CANONICAL_TOOL_SEQUENCE), "deterministic_fallback"
    source = "gemini"
    for required in REQUIRED_TOOLS:
        if required not in names:
            names.append(required)
            source = "gemini_plus_required"
    return names, source


def _validate_tool_output(name, output):
    """Schema-check a tool result before anything trusts it."""
    if not isinstance(output, dict):
        raise ValueError(f"Tool {name} returned non-object output")
    if name == "lookup_building_zone":
        if not isinstance(output.get("zone_code"), str) or not output["zone_code"]:
            raise ValueError("lookup_building_zone missing zone_code")
    elif name in ("search_existing_complaints", "check_open_work_orders"):
        value = output.get("open_matches")
        if not isinstance(value, int) or isinstance(value, bool) or value < 0:
            raise ValueError(f"{name} missing valid open_matches")
    elif name == "find_on_call_technician":
        email = output.get("technician_email")
        sla = output.get("sla_response_minutes")
        if not output.get("primary_technician") or not isinstance(email, str) or "@" not in email:
            raise ValueError("find_on_call_technician missing technician identity")
        if not isinstance(sla, int) or isinstance(sla, bool) or sla <= 0:
            raise ValueError("find_on_call_technician missing valid SLA")
    elif name == "estimate_sla_priority":
        sla = output.get("sla_response_minutes")
        if output.get("priority") not in set(PriorityLevel.values) or not isinstance(sla, int) or sla <= 0:
            raise ValueError("estimate_sla_priority returned invalid output")
    return output


def _unique_duplicate_count(existing, open_orders, category=None):
    """Count distinct prior incidents (SEC-23), not overlapping query hits.

    The same incident appears as a prior complaint, its active run, and
    its work order; unioning complaint IDs counts it once. When a
    category is given, only same-category incidents count - a different
    trade's issue in the same room is a false positive, not a duplicate.
    Returns (count, incident_complaint_ids).
    """
    incident_ids = set()

    def _add(entry):
        if not entry.get("complaint_id"):
            return
        entry_category = entry.get("category")
        if category and entry_category and entry_category != category:
            return
        incident_ids.add(entry["complaint_id"])

    for match in existing.get("matches") or []:
        _add(match)
    for work_order in open_orders.get("work_orders") or []:
        _add(work_order)
    for active_run in open_orders.get("active_runs") or []:
        _add(active_run)
    return len(incident_ids), incident_ids


def _run_category(run):
    return (
        (run.draft_work_order or {}).get("category")
        or (run.extracted or {}).get("category")
        or run.complaint.category_hint
    )


ACTIVE_RUN_STATES = [
    AgentState.RECEIVED,
    AgentState.PLANNING,
    AgentState.EXECUTING_TOOLS,
    AgentState.DRAFT_READY,
    AgentState.AWAITING_APPROVAL,
    AgentState.EXECUTING,
    AgentState.VERIFYING,
]


def _work_order_match_dict(work_order):
    return {
        "work_order_id": str(work_order.pk),
        "work_order_number": work_order.work_order_number,
        "status": work_order.status,
        "email_status": work_order.email_status,
        "category": work_order.category,
        "priority": work_order.priority,
        "building": work_order.building,
        "room_or_zone": work_order.room_or_zone,
        "complaint_id": str(work_order.run.complaint_id),
        "created_at": work_order.created_at.strftime("%Y-%m-%dT%H:%M:%SZ"),
    }


def _live_duplicate_check(locked_run, category):
    """Authoritative duplicate check at approval time (SEC-23).

    An unresolved duplicate incident is a distinct prior complaint with
    the same building + room + category that either already produced a
    work order, or has an earlier still-active run. Returns
    (count, matched_work_orders, incident_complaint_ids).
    """
    complaint = locked_run.complaint
    matched = []
    incident_ids = set()
    for work_order in (
        WorkOrder.objects.filter(
            building__iexact=complaint.building,
            room_or_zone__iexact=complaint.room_or_zone,
            category=category,
        )
        .exclude(run=locked_run)
        .select_related("run")
        .order_by("-created_at")
    ):
        incident_ids.add(work_order.run.complaint_id)
        matched.append(_work_order_match_dict(work_order))
    for other_run in (
        AgentRun.objects.filter(
            complaint__building__iexact=complaint.building,
            complaint__room_or_zone__iexact=complaint.room_or_zone,
            state__in=ACTIVE_RUN_STATES,
        )
        .exclude(pk=locked_run.pk)
        .select_related("complaint")
    ):
        # Earlier complaints win priority; a later duplicate must not
        # block the original incident's approval.
        if other_run.complaint.created_at >= complaint.created_at:
            continue
        if _run_category(other_run) == category:
            incident_ids.add(other_run.complaint_id)
    return len(incident_ids), matched, incident_ids


def _lock_duplicate_scope(locked_run, category):
    """Serialize approvals for the same location+category (SEC-23).

    PostgreSQL: a transaction-scoped advisory lock keyed by
    (building, room, category) - a concurrent approval for a duplicate
    run blocks here until this transaction commits, then its live
    re-check sees this work order and is rejected. SQLite has no row
    locks; the run-row lock in the caller plus the re-check still apply
    to sequential/staggered overlaps.
    """
    complaint = locked_run.complaint
    # Lock matching complaint rows as a portable belt-and-suspenders.
    list(
        Complaint.objects.select_for_update()
        .filter(
            building__iexact=complaint.building,
            room_or_zone__iexact=complaint.room_or_zone,
        )
        .exclude(pk=complaint.pk)
        .values_list("id", flat=True)
    )
    if connection.vendor == "postgresql":
        import zlib

        scope_key = zlib.crc32(
            f"{complaint.building.lower()}|{complaint.room_or_zone.lower()}|{category}".encode()
        ) & 0x7FFFFFFF
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT pg_advisory_xact_lock(%s, %s)", [20261204, scope_key]
            )


def _recipient_error(preview):
    """SEC-06 dispatch guard: approved domains + recipient caps."""
    to_list = preview.get("to") or []
    cc_list = preview.get("cc") or []
    if len(to_list) > 5 or len(cc_list) > 5:
        return "Recipient count exceeds the approved maximum."
    for address in [*to_list, *cc_list]:
        if not email_domain_allowed(address):
            return f"Recipient {address} is outside the approved campus domains."
    return ""


def _persist_outcome(work_order_pk, delivery_pk, *, status, provider_id=None, error="", attempts=None):
    """Persist WO + delivery outcome in one transaction (SEC-25)."""
    with transaction.atomic():
        wo_values = {"email_status": status}
        if provider_id:
            wo_values["provider_message_id"] = provider_id
        WorkOrder.objects.filter(pk=work_order_pk).update(**wo_values)
        delivery_values = {"status": status, "error_message": error or ""}
        if provider_id:
            delivery_values["provider_message_id"] = provider_id
            delivery_values["sent_at"] = timezone.now()
        if attempts is not None:
            delivery_values["attempts"] = attempts
        EmailDelivery.objects.filter(pk=delivery_pk).update(**delivery_values)


def _require_state(locked, expected):
    """Authoritative in-transaction state check (after the row lock)."""
    if locked.state != expected:
        raise ApiConflict(
            detail=f"Run cannot perform this action while in state {locked.state}.",
            current_state=locked.state,
            expected_state=str(expected),
        )


def _fail_run(run, exc):
    message = f"{type(exc).__name__}: {exc}"[:500]
    run.state = AgentState.FAILED
    run.error = {"code": "AGENT_RUN_FAILED", "message": message, "details": {}}
    try:
        run.save(update_fields=["state", "error", "updated_at"])
    except Exception:  # DB itself may be the failure; never mask the original error
        logger.error("failed to persist FAILED state run_id=%s", run.id)
    logger.error("run failed run_id=%s error=%s", run.id, type(exc).__name__)


def build_email_preview(draft, reporter_email):
    """Deterministic email preview (never authored by the LLM)."""
    to = [draft["assigned_to_email"]] if draft.get("assigned_to_email") else []
    # SEC-06: only cc the reporter when their domain is approved.
    cc = (
        [reporter_email]
        if reporter_email and email_domain_allowed(reporter_email)
        else []
    )
    subject = (
        f"[{draft['priority']}] Work Order Draft: {draft['building']} - "
        f"{draft['room_or_zone']}"
    )
    body_text = (
        f"Assigned Technician: {draft.get('assigned_to_name', '')}\n"
        f"Location: {draft['building']}, {draft['room_or_zone']}\n"
        f"Priority: {draft['priority']} ({draft['sla_target_minutes']} min SLA)\n"
        f"Category: {draft['category']}\n"
        f"Work order: {draft['title']}\n"
        f"Safety Note: {draft.get('safety_notes', '')}\n"
    )
    return {
        "status": EmailDispatchStatus.NOT_SENT.value,
        "provider": "resend",
        "to": to,
        "cc": cc,
        "subject": subject,
        "body_text": body_text,
        "provider_message_id": None,
        "sent_at": None,
    }


def refresh_email_preview_for_draft(run, draft):
    """Rebuild recipients/subject/body from an (possibly overridden) draft."""
    previous = run.email_preview or {}
    preview = build_email_preview(draft, run.complaint.reporter_email)
    preview["status"] = previous.get("status", EmailDispatchStatus.NOT_SENT.value)
    preview["provider_message_id"] = previous.get("provider_message_id")
    preview["sent_at"] = previous.get("sent_at")
    return preview


def run_agent(run):
    """Execute planning + read-only tools + drafting. Ends at
    AWAITING_APPROVAL, or FAILED with the partial trace preserved."""
    complaint = run.complaint
    try:
        run.state = AgentState.PLANNING
        run.save(update_fields=["state", "updated_at"])

        # --- Planning (Gemini if configured, deterministic fallback) ---
        gemini_result = None
        planner = GeminiPlanner()
        if planner.is_configured():
            try:
                gemini_result = planner.plan(complaint)
                logger.info("gemini plan accepted run_id=%s", run.id)
            except Exception as exc:  # invalid output, timeout, API error...
                logger.warning(
                    "gemini planning rejected run_id=%s reason=%s",
                    run.id, type(exc).__name__,
                )
                gemini_result = None
        else:
            logger.info("gemini not configured; deterministic planner run_id=%s", run.id)

        rule_category, rule_priority, hazards = classify_complaint(complaint)
        category = rule_category
        priority = rule_priority
        if gemini_result:
            # Gemini may refine within deterministic ceilings: it can raise
            # priority above the hint but never below the rule-based floor,
            # and cannot override a concrete category hint.
            if complaint.category_hint == MaintenanceCategory.OTHER:
                category = gemini_result["category"]
            if PRIORITY_ORDER[gemini_result["priority"]] > PRIORITY_ORDER[priority]:
                priority = gemini_result["priority"]

        # --- Tool selection (Gemini allowlist choice or canonical fallback) ---
        tool_names, tool_selection_source = _plan_tool_names(gemini_result)

        run.extracted = {
            "category": category,
            "priority": priority,
            "equipment": extract_equipment(complaint.description)
            or (gemini_result or {}).get("equipment", ""),
            "hazards": hazards,
            "plan_source": "gemini" if gemini_result else "deterministic_fallback",
            "selected_tools": tool_names,
            "tool_selection": tool_selection_source,
        }
        steps = (gemini_result or {}).get("plan_steps") or DEFAULT_PLAN_STEPS
        _set_plan(run, steps, completed_up_to=0)
        run.save(update_fields=["plan", "extracted", "updated_at"])

        # --- Tool execution (read-only, recorded, results validated) ---
        run.state = AgentState.EXECUTING_TOOLS
        run.save(update_fields=["state", "updated_at"])

        outputs = {}
        completed_step = 0
        for tool_name in tool_names:
            output = execute_tool(
                run,
                tool_name,
                _canonical_tool_args(
                    tool_name,
                    complaint=complaint,
                    run=run,
                    category=category,
                    priority=priority,
                ),
            )
            _validate_tool_output(tool_name, output)
            outputs[tool_name] = output
            completed_step = max(completed_step, TOOL_STEP_INDEX.get(tool_name, 0))
            _mark_plan(run, completed_step)
            run.save(update_fields=["plan", "updated_at"])

        zone = outputs["lookup_building_zone"]
        existing = outputs["search_existing_complaints"]
        open_orders = outputs["check_open_work_orders"]
        technician = outputs["find_on_call_technician"]
        duplicate_matches, duplicate_incident_ids = _unique_duplicate_count(
            existing, open_orders, category
        )
        matched_work_orders = [
            {
                "work_order_id": wo.get("work_order_id"),
                "work_order_number": wo.get("work_order_number"),
                "status": wo.get("status"),
                "email_status": wo.get("email_status", "not_sent"),
                "category": wo.get("category"),
                "priority": wo.get("priority"),
                "building": wo.get("building", complaint.building),
                "room_or_zone": wo.get("room_or_zone", complaint.room_or_zone),
                "complaint_id": wo.get("complaint_id"),
                "created_at": wo.get("created_at"),
            }
            for wo in (open_orders.get("work_orders") or [])
            if not wo.get("category") or wo.get("category") == category
        ]

        # --- Draft synthesis (deterministic fields win over LLM text) ---
        run.state = AgentState.DRAFT_READY
        title = (gemini_result or {}).get("summary_title") or (
            f"{category} issue in {complaint.building} ({complaint.room_or_zone})"
        )
        safety_notes = (gemini_result or {}).get("safety_notes") or ""
        notes_parts = [part for part in hazards if part]
        if safety_notes:
            notes_parts.append(safety_notes)
        if duplicate_matches:
            notes_parts.append(
                f"{duplicate_matches} existing complaint/work order match(es) "
                "found at this location - confirm before dispatch."
            )
        if not notes_parts:
            notes_parts.append(
                "Verify area safety and isolate adjacent hazards before repair."
            )
        action_items = (gemini_result or {}).get("action_items") or [
            f"Inspect {complaint.room_or_zone} in {complaint.building}",
            "Perform containment and corrective maintenance",
            "Log repair notes and complete the inspection checklist",
        ]
        draft = {
            "title": title[:300],
            "building": complaint.building,
            "room_or_zone": complaint.room_or_zone,
            "category": category,
            "priority": priority,
            "assigned_to_name": technician["primary_technician"],
            "assigned_to_email": technician["technician_email"],
            "sla_target_minutes": sla_for(priority),
            "safety_notes": " ".join(notes_parts),
            "action_items": list(action_items)[:6],
            "zone_code": zone.get("zone_code", ""),
            "equipment": run.extracted["equipment"],
            "duplicate_matches": duplicate_matches,
            "duplicate_complaint_ids": sorted(str(i) for i in duplicate_incident_ids),
            "duplicate_work_orders": matched_work_orders,
        }
        run.draft_work_order = draft
        run.email_preview = build_email_preview(draft, complaint.reporter_email)
        _mark_plan(run, len(run.plan) - 1)
        run.state = AgentState.AWAITING_APPROVAL
        run.save(
            update_fields=[
                "draft_work_order", "email_preview", "plan", "state", "updated_at"
            ]
        )
        logger.info("run awaiting approval run_id=%s duplicates=%s", run.id, duplicate_matches)
        return run
    except Exception as exc:
        _fail_run(run, exc)
        return run


def reset_run_for_retry(run):
    """Full reset + re-plan. Refuses when a work order already exists:
    an approved work order must never be deleted/recreated by a retry
    (use retry_notification() for the email-failure case instead)."""
    if WorkOrder.objects.filter(run=run).exists():
        raise ApiConflict(
            detail=(
                "This run already has a persisted work order; a full retry "
                "would duplicate it. Use the notification-only retry instead."
            ),
            current_state=run.state,
            expected_state=str(AgentState.FAILED),
        )
    with transaction.atomic():
        ToolExecution.objects.filter(run=run).delete()
        Approval.objects.filter(run=run).delete()
        EmailDelivery.objects.filter(run=run).delete()
        IdempotencyRecord.objects.filter(run=run).delete()
        WorkOrder.objects.filter(run=run).delete()
        run.plan = []
        run.extracted = {}
        run.draft_work_order = None
        run.email_preview = None
        run.approval_record = None
        run.verification = {"status": "pending", "checks": []}
        run.final_result = None
        run.error = None
        run.state = AgentState.RECEIVED
        run.save()
    return run_agent(run)


def _next_work_order_number():
    year = timezone.now().year
    for _attempt in range(5):
        try:
            with transaction.atomic():
                count = WorkOrder.objects.filter(
                    work_order_number__startswith=f"WO-{year}-"
                ).count()
                return f"WO-{year}-{count + 1:04d}"
        except IntegrityError:
            continue
    raise RuntimeError("Could not allocate a work order number")


def _create_work_order(locked, draft):
    """Create the work order, retrying number allocation on the unique
    constraint (concurrent approvals for *different* runs)."""
    fields = {
        "title": draft.get("title", "")[:300],
        "building": draft.get("building", locked.complaint.building),
        "room_or_zone": draft.get("room_or_zone", locked.complaint.room_or_zone),
        "category": draft.get("category", MaintenanceCategory.OTHER),
        "priority": draft.get("priority", PriorityLevel.MEDIUM),
        "assigned_to_name": draft.get("assigned_to_name", ""),
        "assigned_to_email": draft.get("assigned_to_email", ""),
        "sla_target_minutes": int(draft.get("sla_target_minutes", 480)),
        "safety_notes": draft.get("safety_notes", ""),
        "action_items": draft.get("action_items", []),
        "email_status": EmailDispatchStatus.NOT_SENT.value,
    }
    last_error = None
    for _attempt in range(3):
        try:
            with transaction.atomic():
                return WorkOrder.objects.create(
                    run=locked,
                    work_order_number=_next_work_order_number(),
                    **fields,
                )
        except IntegrityError as exc:
            last_error = exc
            if WorkOrder.objects.filter(run=locked).exists():
                # A concurrent approval for this run won the race (its
                # work order is the OneToOne row). Report a conflict,
                # never a 500 or a duplicate.
                raise ApiConflict(
                    detail="Run was already approved by a concurrent request.",
                    current_state=str(AgentState.EXECUTING.value),
                    expected_state=str(AgentState.AWAITING_APPROVAL.value),
                )
    raise last_error


def reject_run(run, decided_by, reason):
    with transaction.atomic():
        locked = AgentRun.objects.select_for_update().get(pk=run.pk)
        _require_state(locked, AgentState.AWAITING_APPROVAL)
        approval = Approval.objects.create(
            run=locked,
            decision="REJECTED",
            decided_by=decided_by,
            send_email_authorized=False,
            operator_notes=reason,
        )
        locked.approval_record = {
            "decision": "REJECTED",
            "decided_by": approval.decided_by,
            "send_email_authorized": False,
            "operator_notes": reason,
            "decided_at": now_iso(),
        }
        if locked.email_preview:
            locked.email_preview = {
                **locked.email_preview,
                "status": EmailDispatchStatus.NOT_SENT.value,
            }
        locked.state = AgentState.REJECTED
        locked.save(
            update_fields=["approval_record", "email_preview", "state", "updated_at"]
        )
        return locked


def execute_approved_run(run, *, approved_by, send_email, overrides, operator_notes):
    """Persist the approved work order, dispatch email iff authorized,
    then verify against the DB + provider result before completing."""
    overrides = overrides or {}
    with transaction.atomic():
        locked = AgentRun.objects.select_for_update().get(pk=run.pk)
        # Authoritative re-check after the row lock: a concurrent approval
        # that lost the race sees the winner's state here and gets a 409,
        # never a second work order/email.
        _require_state(locked, AgentState.AWAITING_APPROVAL)
        draft = dict(locked.draft_work_order or {})
        for key in ("priority", "assigned_to_name", "assigned_to_email", "safety_notes",
                    "title", "category"):
            if overrides.get(key):
                draft[key] = overrides[key]
        # SEC-23 enforcement (authoritative, inside this transaction):
        # serialize same-location+category approvals, then re-check for
        # unresolved duplicates. Without an explicit non-empty override
        # explanation this rejects with 409 DUPLICATE_WORK_ORDER and the
        # matched work orders in the error details; the transaction
        # rolls back, so no approval/work order/email side effects occur.
        effective_category = (
            draft.get("category")
            or (locked.extracted or {}).get("category")
            or locked.complaint.category_hint
        )
        _lock_duplicate_scope(locked, effective_category)
        live_duplicates, matched_work_orders, _incident_ids = _live_duplicate_check(
            locked, effective_category
        )
        if live_duplicates > 0 and not (operator_notes or "").strip():
            raise ApiDuplicate(
                detail=(
                    "A duplicate work order already exists for this building, "
                    "room and category. Approval is rejected; to proceed, "
                    "resubmit with an explicit explanation in operator_notes."
                ),
                details={
                    "duplicate_matches": live_duplicates,
                    "matched_work_orders": matched_work_orders,
                    "building": locked.complaint.building,
                    "room_or_zone": locked.complaint.room_or_zone,
                    "category": effective_category,
                    "override_requires": "non-empty operator_notes explanation",
                },
            )
        draft["sla_target_minutes"] = SLA_BY_PRIORITY.get(
            draft.get("priority", PriorityLevel.MEDIUM), draft.get("sla_target_minutes", 480)
        )
        locked.draft_work_order = draft
        locked.email_preview = refresh_email_preview_for_draft(locked, draft)
        locked.state = AgentState.EXECUTING

        approval = Approval.objects.create(
            run=locked,
            decision="APPROVED",
            decided_by=approved_by,
            send_email_authorized=bool(send_email),
            operator_notes=operator_notes or "",
        )
        locked.approval_record = {
            "decision": "APPROVED",
            "decided_by": approval.decided_by,
            "send_email_authorized": bool(send_email),
            "operator_notes": operator_notes or "",
            "decided_at": now_iso(),
        }
        if live_duplicates > 0:
            # Audit trail (SEC-23): the Approval row stores the reason in
            # operator_notes; mirror the override facts on the run record.
            locked.approval_record.update(
                {
                    "duplicate_override": True,
                    "duplicate_matches": live_duplicates,
                    "matched_work_order_numbers": [
                        m["work_order_number"] for m in matched_work_orders
                    ],
                }
            )
        work_order = _create_work_order(locked, draft)
        delivery = EmailDelivery.objects.create(
            run=locked,
            work_order=work_order,
            status=(
                EmailDispatchStatus.NOT_SENT.value
                if send_email
                else EmailDispatchStatus.SKIPPED_BY_USER.value
            ),
            to_emails=list((locked.email_preview or {}).get("to") or []),
            cc_emails=list((locked.email_preview or {}).get("cc") or []),
            subject=(locked.email_preview or {}).get("subject", ""),
            body_text=(locked.email_preview or {}).get("body_text", ""),
        )
        locked.save(
            update_fields=[
                "draft_work_order", "email_preview", "approval_record", "state", "updated_at"
            ]
        )
        run_pk = locked.pk
        work_order_pk = work_order.pk
        delivery_pk = delivery.pk

    # --- Email dispatch (post-transaction, only if explicitly authorized) ---
    run.refresh_from_db()
    draft = run.draft_work_order or {}
    preview = dict(run.email_preview or {})
    email_error = ""
    if send_email:
        recipient_error = _recipient_error(preview)
        if recipient_error:
            email_error = recipient_error
            preview["status"] = EmailDispatchStatus.FAILED.value
            _persist_outcome(
                work_order_pk, delivery_pk,
                status=EmailDispatchStatus.FAILED.value,
                error=email_error, attempts=1,
            )
            logger.error("email dispatch blocked by recipient policy run_id=%s", run_pk)
        else:
            try:
                provider_id = ResendClient().send(
                    to=preview.get("to") or [],
                    cc=preview.get("cc") or [],
                    subject=preview.get("subject", ""),
                    body_text=preview.get("body_text", ""),
                    idempotency_key=f"fixflow-run-{run_pk}",
                )
            except ExternalServiceError as exc:
                email_error = str(exc)[:500]
                preview["status"] = EmailDispatchStatus.FAILED.value
                _persist_outcome(
                    work_order_pk, delivery_pk,
                    status=EmailDispatchStatus.FAILED.value,
                    error=email_error, attempts=1,
                )
                logger.error("email dispatch failed run_id=%s", run_pk)
            else:
                preview["status"] = EmailDispatchStatus.SENT.value
                preview["provider_message_id"] = provider_id
                preview["sent_at"] = now_iso()
                _persist_outcome(
                    work_order_pk, delivery_pk,
                    status=EmailDispatchStatus.SENT.value,
                    provider_id=provider_id, attempts=1,
                )
                logger.info("email dispatched run_id=%s provider_id_present=%s", run_pk, bool(provider_id))
    else:
        preview["status"] = EmailDispatchStatus.SKIPPED_BY_USER.value
        with transaction.atomic():
            WorkOrder.objects.filter(pk=work_order_pk).update(
                email_status=EmailDispatchStatus.SKIPPED_BY_USER.value
            )
            EmailDelivery.objects.filter(pk=delivery_pk).update(
                status=EmailDispatchStatus.SKIPPED_BY_USER.value
            )

    return _finalize_verification(
        run,
        work_order_pk,
        send_email_authorized=bool(send_email),
        preview=preview,
        email_error=email_error,
    )


def _finalize_verification(run, work_order_pk, *, send_email_authorized, preview, email_error=""):
    """Verify against actual DB/provider state and set the terminal state.

    COMPLETED only when every required check passes. A failed email check
    preserves the persisted work order but marks the run FAILED (partial
    execution failure) with a notification-retry hint; final_result then
    describes the partial outcome instead of claiming success.
    """
    run.refresh_from_db()
    persisted = WorkOrder.objects.filter(pk=work_order_pk).first()
    checks = [
        {
            "name": "work_order_persisted",
            "passed": persisted is not None,
            "detail": (
                f"Persisted as {persisted.work_order_number} in PostgreSQL"
                if persisted is not None
                else "Work order record could not be re-read - persistence failed"
            ),
        },
        {
            "name": "sla_timer_started",
            "passed": bool(persisted and persisted.sla_target_minutes > 0),
            "detail": (
                f"{persisted.sla_target_minutes}-minute {persisted.priority} SLA deadline recorded"
                if persisted is not None
                else "No SLA recorded (no work order)"
            ),
        },
    ]
    if not send_email_authorized:
        checks.append({
            "name": "email_dispatch_verified",
            "passed": True,
            "detail": "Skipped by operator - no email dispatched.",
        })
    elif preview.get("status") == EmailDispatchStatus.SENT.value and preview.get("provider_message_id"):
        checks.append({
            "name": "email_dispatch_verified",
            "passed": True,
            "detail": f"Resend accepted message id {preview['provider_message_id']}",
        })
    else:
        checks.append({
            "name": "email_dispatch_verified",
            "passed": False,
            "detail": f"Email dispatch failed: {email_error or 'no provider message id returned'}",
        })

    verification_status = "passed" if all(c["passed"] for c in checks) else "failed"
    all_passed = verification_status == "passed" and persisted is not None
    email_status = persisted.email_status if persisted else preview.get("status")

    run.email_preview = preview
    run.verification = {"status": verification_status, "checks": checks}

    if persisted is None:
        run.state = AgentState.FAILED
        run.error = {
            "code": "VERIFICATION_FAILED",
            "message": "Work order could not be verified in the database after execution.",
            "details": {},
        }
        run.final_result = None
    elif all_passed:
        if email_status == EmailDispatchStatus.SENT.value:
            summary = (
                f"Work order {persisted.work_order_number} created and dispatched to "
                f"{persisted.assigned_to_name} via Resend."
            )
        else:
            summary = (
                f"Work order {persisted.work_order_number} created for "
                f"{persisted.assigned_to_name}; email skipped by operator."
            )
        run.state = AgentState.COMPLETED
        run.error = None
        run.final_result = {
            "work_order_id": str(persisted.pk),
            "work_order_number": persisted.work_order_number,
            "summary": summary,
            "email_status": email_status,
            "completed_at": now_iso(),
        }
    else:
        summary = (
            f"Work order {persisted.work_order_number} was created and persisted, "
            f"but execution is only partially complete: the Resend notification "
            f"failed ({email_error or 'no provider message id returned'}). "
            f"Retry the notification only - the work order will not be recreated."
        )
        run.state = AgentState.FAILED
        run.error = {
            "code": "EMAIL_DISPATCH_FAILED",
            "message": summary,
            "details": {
                "work_order_number": persisted.work_order_number,
                "work_order_id": str(persisted.pk),
                "email_status": email_status,
                "notification_retry_available": email_status == EmailDispatchStatus.FAILED.value,
            },
        }
        run.final_result = {
            "work_order_id": str(persisted.pk),
            "work_order_number": persisted.work_order_number,
            "summary": summary,
            "email_status": email_status,
            "completed_at": now_iso(),
        }
    run.save(
        update_fields=[
            "state", "error", "email_preview", "verification", "final_result", "updated_at"
        ]
    )
    logger.info(
        "run finalized run_id=%s state=%s verification=%s email=%s",
        run.id, run.state, verification_status, email_status,
    )
    return run


def retry_notification(run):
    """Notification-only retry for a FAILED run whose work order exists
    and whose email dispatch failed. Never creates/deletes a work order;
    reuses the stored preview and the same Resend idempotency key.

    SEC-25 protections:
    * Reconciliation first: if a provider message id is already recorded
      on either row (crash between send and update), sync the other row
      and finalize WITHOUT sending again.
    * Claim mutual exclusion: the retry claims the delivery
      (status=sending + claimed_at) inside the row-locked transaction;
      a concurrent retry gets 409 instead of double-sending. A claim
      older than 60s is considered stale (crashed attempt) and retaken.
    """
    import datetime as _dt

    reconciled_preview = None
    with transaction.atomic():
        locked = AgentRun.objects.select_for_update().get(pk=run.pk)
        work_order = WorkOrder.objects.filter(run=locked).first()
        if work_order is None:
            raise ApiConflict(
                detail="No persisted work order exists to retry a notification for.",
                current_state=locked.state,
                expected_state=str(AgentState.FAILED),
            )
        delivery = (
            EmailDelivery.objects.filter(run=locked, work_order=work_order)
            .order_by("-created_at")
            .first()
        )
        if delivery is None:
            delivery = EmailDelivery.objects.create(
                run=locked,
                work_order=work_order,
                status=EmailDispatchStatus.FAILED.value,
                to_emails=list((locked.email_preview or {}).get("to") or []),
                cc_emails=list((locked.email_preview or {}).get("cc") or []),
                subject=(locked.email_preview or {}).get("subject", ""),
                body_text=(locked.email_preview or {}).get("body_text", ""),
            )
        work_order_pk = work_order.pk
        delivery_pk = delivery.pk

        # --- Reconciliation: provider already accepted this email ---
        provider_id = delivery.provider_message_id or work_order.provider_message_id
        if provider_id:
            _persist_outcome(
                work_order_pk, delivery_pk,
                status=EmailDispatchStatus.SENT.value,
                provider_id=provider_id,
                attempts=int(delivery.attempts or 0) or 1,
            )
            reconciled_preview = dict(locked.email_preview or {})
            reconciled_preview["status"] = EmailDispatchStatus.SENT.value
            reconciled_preview["provider_message_id"] = provider_id
            reconciled_preview["sent_at"] = (
                reconciled_preview.get("sent_at")
                or (delivery.sent_at.strftime("%Y-%m-%dT%H:%M:%SZ") if delivery.sent_at else now_iso())
            )
            logger.info(
                "notification retry reconciled already-sent delivery run_id=%s", locked.pk
            )

        if reconciled_preview is None:
            if work_order.email_status != EmailDispatchStatus.FAILED.value:
                raise ApiConflict(
                    detail=(
                        "Notification retry is only available when the previous "
                        "email dispatch failed."
                    ),
                    current_state=locked.state,
                    expected_state=str(AgentState.FAILED),
                )
            authorized = Approval.objects.filter(
                run=locked, decision="APPROVED", send_email_authorized=True
            ).exists()
            if not authorized:
                raise ApiConflict(
                    detail="Email dispatch was not authorized for this run.",
                    current_state=locked.state,
                    expected_state=str(AgentState.FAILED),
                )
            # --- Claim: one in-flight retry at a time ---
            now = timezone.now()
            if (
                delivery.status == "sending"
                and delivery.claimed_at is not None
                and (now - delivery.claimed_at) < _dt.timedelta(seconds=60)
            ):
                raise ApiConflict(
                    detail="A notification retry is already in progress for this run.",
                    current_state=locked.state,
                    expected_state=str(AgentState.FAILED.value),
                )
            delivery.status = "sending"
            delivery.claimed_at = now
            delivery.attempts = int(delivery.attempts or 0) + 1
            delivery.save(update_fields=["status", "claimed_at", "attempts"])
            attempt_number = delivery.attempts
            preview = dict(locked.email_preview or {})
            locked.state = AgentState.VERIFYING
            locked.save(update_fields=["state", "updated_at"])

    if reconciled_preview is not None:
        return _finalize_verification(
            run,
            work_order_pk,
            send_email_authorized=True,
            preview=reconciled_preview,
            email_error="",
        )

    email_error = ""
    recipient_error = _recipient_error(preview)
    if recipient_error:
        email_error = recipient_error
        preview["status"] = EmailDispatchStatus.FAILED.value
        preview["provider_message_id"] = None
        _persist_outcome(
            work_order_pk, delivery_pk,
            status=EmailDispatchStatus.FAILED.value, error=email_error,
        )
        logger.error("notification retry blocked by recipient policy run_id=%s", run.pk)
    else:
        try:
            provider_id = ResendClient().send(
                to=preview.get("to") or [],
                cc=preview.get("cc") or [],
                subject=preview.get("subject", ""),
                body_text=preview.get("body_text", ""),
                idempotency_key=f"fixflow-run-{run.pk}",
            )
        except ExternalServiceError as exc:
            email_error = str(exc)[:500]
            preview["status"] = EmailDispatchStatus.FAILED.value
            preview["provider_message_id"] = None
            _persist_outcome(
                work_order_pk, delivery_pk,
                status=EmailDispatchStatus.FAILED.value, error=email_error,
            )
            logger.error(
                "notification retry failed run_id=%s attempt=%s", run.pk, attempt_number
            )
        else:
            preview["status"] = EmailDispatchStatus.SENT.value
            preview["provider_message_id"] = provider_id
            preview["sent_at"] = now_iso()
            _persist_outcome(
                work_order_pk, delivery_pk,
                status=EmailDispatchStatus.SENT.value, provider_id=provider_id,
            )
            logger.info(
                "notification retry sent run_id=%s attempt=%s", run.pk, attempt_number
            )

    return _finalize_verification(
        run,
        work_order_pk,
        send_email_authorized=True,
        preview=preview,
        email_error=email_error,
    )
