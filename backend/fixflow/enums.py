"""Canonical enums from docs/API_CONTRACT.md section 2."""

from django.db import models


class AgentState(models.TextChoices):
    RECEIVED = "RECEIVED", "Received"
    PLANNING = "PLANNING", "Planning"
    EXECUTING_TOOLS = "EXECUTING_TOOLS", "Executing tools"
    DRAFT_READY = "DRAFT_READY", "Draft ready"
    AWAITING_APPROVAL = "AWAITING_APPROVAL", "Awaiting approval"
    EXECUTING = "EXECUTING", "Executing"
    VERIFYING = "VERIFYING", "Verifying"
    COMPLETED = "COMPLETED", "Completed"
    REJECTED = "REJECTED", "Rejected"
    FAILED = "FAILED", "Failed"


class PriorityLevel(models.TextChoices):
    LOW = "LOW", "Low"
    MEDIUM = "MEDIUM", "Medium"
    HIGH = "HIGH", "High"
    EMERGENCY = "EMERGENCY", "Emergency"


PRIORITY_ORDER = {
    PriorityLevel.LOW: 0,
    PriorityLevel.MEDIUM: 1,
    PriorityLevel.HIGH: 2,
    PriorityLevel.EMERGENCY: 3,
}

SLA_BY_PRIORITY = {
    PriorityLevel.EMERGENCY: 30,
    PriorityLevel.HIGH: 120,
    PriorityLevel.MEDIUM: 480,
    PriorityLevel.LOW: 1440,
}


class MaintenanceCategory(models.TextChoices):
    ELECTRICAL = "ELECTRICAL", "Electrical"
    PLUMBING = "PLUMBING", "Plumbing"
    HVAC = "HVAC", "HVAC"
    STRUCTURAL = "STRUCTURAL", "Structural"
    IT_NETWORK = "IT_NETWORK", "IT / Network"
    SAFETY_SECURITY = "SAFETY_SECURITY", "Safety & Security"
    CUSTODIAL = "CUSTODIAL", "Custodial"
    OTHER = "OTHER", "Other"


class StepStatus(models.TextChoices):
    PENDING = "pending", "Pending"
    RUNNING = "running", "Running"
    COMPLETED = "completed", "Completed"
    FAILED = "failed", "Failed"
    SKIPPED = "skipped", "Skipped"


class EmailDispatchStatus(models.TextChoices):
    NOT_SENT = "not_sent", "Not sent"
    SKIPPED_BY_USER = "skipped_by_user", "Skipped by user"
    SENT = "sent", "Sent"
    FAILED = "failed", "Failed"


class WorkOrderStatus(models.TextChoices):
    OPEN = "OPEN", "Open"
    CLOSED = "CLOSED", "Closed"


class ToolExecutionStatus(models.TextChoices):
    PENDING = "pending", "Pending"
    RUNNING = "running", "Running"
    COMPLETED = "completed", "Completed"
    FAILED = "failed", "Failed"


# Maps backend state -> frontend workflow stage key (docs/ARCHITECTURE.md stages).
STATE_TO_STAGE = {
    AgentState.RECEIVED: "complaint",
    AgentState.PLANNING: "plan",
    AgentState.EXECUTING_TOOLS: "tool_execution",
    AgentState.DRAFT_READY: "draft_work_order",
    AgentState.AWAITING_APPROVAL: "user_approval",
    AgentState.EXECUTING: "execution",
    AgentState.VERIFYING: "verification",
    AgentState.COMPLETED: "final_result",
    AgentState.REJECTED: "user_approval",
    AgentState.FAILED: "complaint",
}
