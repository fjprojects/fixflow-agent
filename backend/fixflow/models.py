import uuid

from django.conf import settings
from django.db import models

from .enums import (
    AgentState,
    EmailDispatchStatus,
    MaintenanceCategory,
    PriorityLevel,
    ToolExecutionStatus,
    WorkOrderStatus,
)


def default_verification():
    return {"status": "pending", "checks": []}


class Complaint(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    reporter_name = models.CharField(max_length=120)
    reporter_email = models.EmailField()
    building = models.CharField(max_length=120)
    room_or_zone = models.CharField(max_length=120)
    category_hint = models.CharField(
        max_length=32, choices=MaintenanceCategory.choices, default=MaintenanceCategory.OTHER
    )
    urgency_hint = models.CharField(
        max_length=32, choices=PriorityLevel.choices, default=PriorityLevel.MEDIUM
    )
    description = models.TextField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.building} / {self.room_or_zone}"


class AgentRun(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    complaint = models.ForeignKey(
        Complaint, on_delete=models.CASCADE, related_name="agent_runs"
    )
    state = models.CharField(
        max_length=32, choices=AgentState.choices, default=AgentState.RECEIVED
    )
    plan = models.JSONField(default=list, blank=True)
    extracted = models.JSONField(default=dict, blank=True)
    draft_work_order = models.JSONField(null=True, blank=True)
    email_preview = models.JSONField(null=True, blank=True)
    approval_record = models.JSONField(null=True, blank=True)
    verification = models.JSONField(default=default_verification, blank=True)
    final_result = models.JSONField(null=True, blank=True)
    error = models.JSONField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"AgentRun({self.id})[{self.state}]"

    @property
    def latest_run_priority(self):
        draft = self.draft_work_order or {}
        return draft.get("priority") or self.complaint.urgency_hint


class ToolExecution(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    run = models.ForeignKey(
        AgentRun, on_delete=models.CASCADE, related_name="tool_executions"
    )
    sequence = models.PositiveIntegerField(default=0)
    tool_name = models.CharField(max_length=80)
    arguments = models.JSONField(default=dict, blank=True)
    output = models.JSONField(null=True, blank=True)
    status = models.CharField(
        max_length=32,
        choices=ToolExecutionStatus.choices,
        default=ToolExecutionStatus.PENDING,
    )
    duration_ms = models.IntegerField(null=True, blank=True)
    executed_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["sequence", "executed_at"]


class WorkOrder(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    run = models.OneToOneField(
        AgentRun, on_delete=models.CASCADE, related_name="work_order"
    )
    work_order_number = models.CharField(max_length=32, unique=True)
    title = models.CharField(max_length=300)
    building = models.CharField(max_length=120)
    room_or_zone = models.CharField(max_length=120)
    category = models.CharField(max_length=32, choices=MaintenanceCategory.choices)
    priority = models.CharField(max_length=32, choices=PriorityLevel.choices)
    assigned_to_name = models.CharField(max_length=120, blank=True, default="")
    assigned_to_email = models.EmailField(blank=True, default="")
    sla_target_minutes = models.PositiveIntegerField()
    safety_notes = models.TextField(blank=True, default="")
    action_items = models.JSONField(default=list, blank=True)
    status = models.CharField(
        max_length=16, choices=WorkOrderStatus.choices, default=WorkOrderStatus.OPEN
    )
    email_status = models.CharField(
        max_length=32,
        choices=EmailDispatchStatus.choices,
        default=EmailDispatchStatus.NOT_SENT,
    )
    provider_message_id = models.CharField(max_length=120, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return self.work_order_number


class Approval(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    run = models.ForeignKey(AgentRun, on_delete=models.CASCADE, related_name="approvals")
    decision = models.CharField(max_length=16)  # APPROVED / REJECTED
    decided_by = models.CharField(max_length=120)
    send_email_authorized = models.BooleanField(default=False)
    operator_notes = models.TextField(blank=True, default="")
    decided_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["decided_at"]


class EmailDelivery(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    run = models.ForeignKey(
        AgentRun, on_delete=models.CASCADE, related_name="email_deliveries"
    )
    work_order = models.ForeignKey(
        WorkOrder, on_delete=models.SET_NULL, null=True, blank=True,
        related_name="email_deliveries",
    )
    status = models.CharField(
        max_length=32, choices=EmailDispatchStatus.choices,
        default=EmailDispatchStatus.NOT_SENT,
    )
    to_emails = models.JSONField(default=list, blank=True)
    cc_emails = models.JSONField(default=list, blank=True)
    subject = models.CharField(max_length=300, blank=True, default="")
    body_text = models.TextField(blank=True, default="")
    provider_message_id = models.CharField(max_length=120, null=True, blank=True)
    error_message = models.TextField(blank=True, default="")
    attempts = models.PositiveIntegerField(default=0)
    # Claim timestamp for notification-retry mutual exclusion (SEC-25):
    # a fresh "sending" claim blocks concurrent retries from double-sending.
    claimed_at = models.DateTimeField(null=True, blank=True)
    sent_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]


class IdempotencyRecord(models.Model):
    """Stored approve() response snapshots; replays never re-execute side effects."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    run = models.ForeignKey(
        AgentRun, on_delete=models.CASCADE, related_name="idempotency_records"
    )
    endpoint = models.CharField(max_length=32, default="approve")
    key = models.CharField(max_length=128)
    status_code = models.PositiveIntegerField(default=200)
    response = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["run", "endpoint", "key"], name="uniq_run_endpoint_key"
            )
        ]



class AccountEmailVerification(models.Model):
    """Short-lived, one-time email verification challenge for reporter signup."""

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="email_verification",
    )
    code_hash = models.CharField(max_length=128)
    expires_at = models.DateTimeField()
    attempts = models.PositiveSmallIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = "account email verification"
        verbose_name_plural = "account email verifications"

    def __str__(self):
        return f"Email verification for {self.user_id}"
