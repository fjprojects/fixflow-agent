"""Agent orchestrator: RECEIVED -> ... -> AWAITING_APPROVAL, then (only
after explicit human approval) EXECUTING -> VERIFYING -> COMPLETED.

Design rules enforced here:
* Gemini output is validated and only used for title/safety/action items
  and plan wording. Category ceilings, priority, technician, SLA and all
  IDs come from deterministic backend data.
* Read-only tools run before approval; no work order is persisted and no
  email is sent before approval.
* A run is only marked COMPLETED after re-reading the work order from
  the DB and checking the real email outcome.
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
from .clients import ExternalServiceError, GeminiPlanner, ResendClient
from .roster import classify_complaint, extract_equipment, sla_for
from .tools import execute_tool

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

        run.extracted = {
            "category": category,
            "priority": priority,
            "equipment": extract_equipment(complaint.description)
            or (gemini_result or {}).get("equipment", ""),
            "hazards": hazards,
            "plan_source": "gemini" if gemini_result else "deterministic_fallback",
        }
        steps = (gemini_result or {}).get("plan_steps") or DEFAULT_PLAN_STEPS
        _set_plan(run, steps, completed_up_to=0)
        run.save(update_fields=["plan", "extracted", "updated_at"])

        # --- Tool execution (read-only, recorded) ---
        run.state = AgentState.EXECUTING_TOOLS
        run.save(update_fields=["state", "updated_at"])

        zone = execute_tool(
            run,
            "lookup_building_zone",
            {"building": complaint.building, "room_or_zone": complaint.room_or_zone},
        )
        _mark_plan(run, 0)
        run.save(update_fields=["plan", "updated_at"])

        existing = execute_tool(
            run,
            "search_existing_complaints",
            {
                "building": complaint.building,
                "room_or_zone": complaint.room_or_zone,
                "exclude_complaint_id": str(complaint.id),
            },
        )
        duplicate_matches = int(existing.get("match_count") or 0)
        _mark_plan(run, 1)
        run.save(update_fields=["plan", "updated_at"])

        open_orders = execute_tool(
            run,
            "check_open_work_orders",
            {
                "building": complaint.building,
                "room_or_zone": complaint.room_or_zone,
                "exclude_run_id": str(run.id),
            },
        )
        duplicate_matches += int(open_orders.get("open_matches") or 0)
        run.save(update_fields=["plan", "updated_at"])

        technician = execute_tool(
            run,
            "find_on_call_technician",
            {"category": category, "priority": priority},
        )
        _mark_plan(run, 2)
        run.save(update_fields=["plan", "updated_at"])

        execute_tool(run, "estimate_sla_priority", {"priority": priority})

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


def reject_run(run, decided_by, reason):
    with transaction.atomic():
        locked = AgentRun.objects.select_for_update().get(pk=run.pk)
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
        work_order = WorkOrder.objects.create(
            run=locked,
            work_order_number=_next_work_order_number(),
            title=draft.get("title", "")[:300],
            building=draft.get("building", locked.complaint.building),
            room_or_zone=draft.get("room_or_zone", locked.complaint.room_or_zone),
            category=draft.get("category", MaintenanceCategory.OTHER),
            priority=draft.get("priority", PriorityLevel.MEDIUM),
            assigned_to_name=draft.get("assigned_to_name", ""),
            assigned_to_email=draft.get("assigned_to_email", ""),
            sla_target_minutes=int(draft.get("sla_target_minutes", 480)),
            safety_notes=draft.get("safety_notes", ""),
            action_items=draft.get("action_items", []),
            email_status=EmailDispatchStatus.NOT_SENT.value,
        )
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

    # --- Verification against actual DB/provider state ---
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
    if not send_email:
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

    verification_status = (
        "passed" if all(check["passed"] for check in checks) else "failed"
    )
    # The work order is the primary outcome; an email-step failure is
    # reported honestly via email_status/verification rather than faked,
    # but it does not erase the persisted work order.
    email_status = (persisted.email_status if persisted else preview.get("status"))
    if email_status == EmailDispatchStatus.SENT.value:
        summary = (
            f"Work order {persisted.work_order_number} created and dispatched to "
            f"{persisted.assigned_to_name} via Resend."
        )
    elif email_status == EmailDispatchStatus.FAILED.value:
        summary = (
            f"Work order {persisted.work_order_number} created, but the Resend "
            f"notification failed: {email_error}"
        )
    else:
        summary = (
            f"Work order {persisted.work_order_number} created for "
            f"{persisted.assigned_to_name}; email skipped by operator."
        )

    run.state = AgentState.VERIFYING
    run.email_preview = preview
    run.verification = {"status": verification_status, "checks": checks}
    run.final_result = {
        "work_order_id": str(persisted.pk),
        "work_order_number": persisted.work_order_number,
        "summary": summary,
        "email_status": email_status,
        "completed_at": now_iso(),
    }
    if persisted is None:
        run.state = AgentState.FAILED
        run.error = {
            "code": "VERIFICATION_FAILED",
            "message": "Work order could not be verified in the database after execution.",
            "details": {},
        }
    else:
        run.state = AgentState.COMPLETED
    run.save(
        update_fields=[
            "state", "error", "email_preview", "verification", "final_result", "updated_at"
        ]
        if persisted is None
        else ["state", "email_preview", "verification", "final_result", "updated_at"]
    )
    logger.info("run completed run_id=%s verification=%s email=%s", run.id, verification_status, email_status)
    return run
