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

from django.db import IntegrityError, transaction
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
from ..exceptions import ApiConflict
from .clients import ExternalServiceError, GeminiPlanner, ResendClient
from .roster import classify_complaint, extract_equipment, sla_for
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
    cc = [reporter_email] if reporter_email else []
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
        duplicate_matches = int(existing.get("match_count") or 0) + int(
            open_orders.get("open_matches") or 0
        )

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
        client = ResendClient()
        try:
            provider_id = client.send(
                to=preview.get("to") or [],
                cc=preview.get("cc") or [],
                subject=preview.get("subject", ""),
                body_text=preview.get("body_text", ""),
                idempotency_key=f"fixflow-run-{run_pk}",
            )
        except ExternalServiceError as exc:
            email_error = str(exc)[:500]
            preview["status"] = EmailDispatchStatus.FAILED.value
            WorkOrder.objects.filter(pk=work_order_pk).update(
                email_status=EmailDispatchStatus.FAILED.value
            )
            EmailDelivery.objects.filter(pk=delivery_pk).update(
                status=EmailDispatchStatus.FAILED.value, error_message=email_error, attempts=1
            )
            logger.error("email dispatch failed run_id=%s", run_pk)
        else:
            preview["status"] = EmailDispatchStatus.SENT.value
            preview["provider_message_id"] = provider_id
            preview["sent_at"] = now_iso()
            WorkOrder.objects.filter(pk=work_order_pk).update(
                email_status=EmailDispatchStatus.SENT.value,
                provider_message_id=provider_id,
            )
            EmailDelivery.objects.filter(pk=delivery_pk).update(
                status=EmailDispatchStatus.SENT.value,
                provider_message_id=provider_id,
                attempts=1,
                sent_at=timezone.now(),
            )
            logger.info("email dispatched run_id=%s provider_id_present=%s", run_pk, bool(provider_id))
    else:
        preview["status"] = EmailDispatchStatus.SKIPPED_BY_USER.value
        WorkOrder.objects.filter(pk=work_order_pk).update(
            email_status=EmailDispatchStatus.SKIPPED_BY_USER.value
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
    reuses the stored preview and the same Resend idempotency key."""
    with transaction.atomic():
        locked = AgentRun.objects.select_for_update().get(pk=run.pk)
        work_order = WorkOrder.objects.filter(run=locked).first()
        if work_order is None:
            raise ApiConflict(
                detail="No persisted work order exists to retry a notification for.",
                current_state=locked.state,
                expected_state=str(AgentState.FAILED),
            )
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
        preview = dict(locked.email_preview or {})
        work_order_pk = work_order.pk
        delivery_pk = delivery.pk
        attempts_before = int(delivery.attempts or 0)
        locked.state = AgentState.VERIFYING
        locked.save(update_fields=["state", "updated_at"])

    email_error = ""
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
        EmailDelivery.objects.filter(pk=delivery_pk).update(
            status=EmailDispatchStatus.FAILED.value,
            error_message=email_error,
            attempts=attempts_before + 1,
        )
        logger.error("notification retry failed run_id=%s attempt=%s", run.pk, attempts_before + 1)
    else:
        preview["status"] = EmailDispatchStatus.SENT.value
        preview["provider_message_id"] = provider_id
        preview["sent_at"] = now_iso()
        WorkOrder.objects.filter(pk=work_order_pk).update(
            email_status=EmailDispatchStatus.SENT.value,
            provider_message_id=provider_id,
        )
        EmailDelivery.objects.filter(pk=delivery_pk).update(
            status=EmailDispatchStatus.SENT.value,
            provider_message_id=provider_id,
            attempts=attempts_before + 1,
            error_message="",
            sent_at=timezone.now(),
        )
        logger.info("notification retry sent run_id=%s attempt=%s", run.pk, attempts_before + 1)

    return _finalize_verification(
        run,
        work_order_pk,
        send_email_authorized=True,
        preview=preview,
        email_error=email_error,
    )
