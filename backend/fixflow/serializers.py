from django.conf import settings
from rest_framework import serializers

from .enums import STATE_TO_STAGE, AgentState, MaintenanceCategory
from .models import AgentRun, Complaint, ToolExecution, WorkOrder
from .services.roster import email_domain_allowed


class ComplaintSerializer(serializers.ModelSerializer):
    reporter_name = serializers.CharField(min_length=2, max_length=120)
    building = serializers.CharField(min_length=2, max_length=120)
    room_or_zone = serializers.CharField(min_length=1, max_length=120)
    description = serializers.CharField(min_length=10, max_length=4000)
    category_hint = serializers.ChoiceField(
        choices=Complaint._meta.get_field("category_hint").choices,
        required=False,
        default="OTHER",
    )
    urgency_hint = serializers.ChoiceField(
        choices=Complaint._meta.get_field("urgency_hint").choices,
        required=False,
        default="MEDIUM",
    )

    class Meta:
        model = Complaint
        fields = [
            "id", "reporter_name", "reporter_email", "building", "room_or_zone",
            "category_hint", "urgency_hint", "description", "created_at",
        ]
        read_only_fields = ["id", "created_at"]


class LatestRunSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    state = serializers.CharField()
    priority = serializers.SerializerMethodField()
    updated_at = serializers.DateTimeField()

    def get_priority(self, run):
        return run.latest_run_priority


class ComplaintListSerializer(serializers.ModelSerializer):
    latest_run = serializers.SerializerMethodField()

    class Meta:
        model = Complaint
        fields = ["id", "building", "room_or_zone", "description", "created_at", "latest_run"]

    def get_latest_run(self, complaint):
        run = complaint.agent_runs.order_by("-created_at").first()
        if run is None:
            return None
        return LatestRunSerializer(run).data


class ToolExecutionSerializer(serializers.ModelSerializer):
    class Meta:
        model = ToolExecution
        fields = [
            "id", "tool_name", "arguments", "status", "duration_ms", "output", "executed_at",
        ]


class AgentRunSerializer(serializers.ModelSerializer):
    complaint = ComplaintSerializer(read_only=True)
    tool_executions = ToolExecutionSerializer(many=True, read_only=True)
    approval = serializers.SerializerMethodField()

    class Meta:
        model = AgentRun
        fields = [
            "id", "complaint", "state", "error", "plan", "tool_executions",
            "draft_work_order", "email_preview", "approval", "verification",
            "final_result", "created_at", "updated_at",
        ]
        read_only_fields = fields

    def get_approval(self, run):
        return run.approval_record


class AgentRunMiniSerializer(serializers.ModelSerializer):
    complaint_id = serializers.UUIDField(source="complaint.id", read_only=True)
    current_stage = serializers.SerializerMethodField()

    class Meta:
        model = AgentRun
        fields = ["id", "complaint_id", "state", "current_stage", "created_at", "updated_at"]

    def get_current_stage(self, run):
        if run.state == AgentState.FAILED:
            # Mirror the frontend's failed-stage inference.
            if run.verification and run.verification.get("checks"):
                return "verification"
            if run.approval_record:
                return "execution"
            if run.draft_work_order:
                return "draft_work_order"
            if run.tool_executions.exists():
                return "tool_execution"
            if run.plan:
                return "plan"
            return "complaint"
        return STATE_TO_STAGE.get(run.state, "complaint")


class ApproveOverridesSerializer(serializers.Serializer):
    priority = serializers.ChoiceField(required=False, choices=[
        "LOW", "MEDIUM", "HIGH", "EMERGENCY",
    ])
    title = serializers.CharField(required=False, min_length=3, max_length=300)
    # SEC-05: category is a real choice, never a free string.
    category = serializers.ChoiceField(
        required=False,
        choices=[choice.value for choice in MaintenanceCategory],
    )
    assigned_to_name = serializers.CharField(
        required=False, allow_blank=True, max_length=120
    )
    assigned_to_email = serializers.EmailField(required=False, allow_blank=True)
    safety_notes = serializers.CharField(required=False, allow_blank=True, max_length=2000)

    def validate_assigned_to_email(self, value):
        # SEC-06: recipients are restricted to approved campus domains.
        if value and not email_domain_allowed(value):
            allowed = ", ".join(getattr(settings, "EMAIL_ALLOWED_DOMAINS", []))
            raise serializers.ValidationError(
                f"Recipient domain is not in the approved list ({allowed})."
            )
        return value


class ApproveSerializer(serializers.Serializer):
    approved_by = serializers.CharField(min_length=2, max_length=120)
    # Must be an explicit JSON boolean; missing/invalid -> 400 VALIDATION_ERROR.
    send_email = serializers.BooleanField(required=True)
    overrides = ApproveOverridesSerializer(required=False, default=dict)
    operator_notes = serializers.CharField(
        required=False, allow_blank=True, max_length=2000, default=""
    )


class RejectSerializer(serializers.Serializer):
    rejected_by = serializers.CharField(required=False, max_length=120, default="")
    reason = serializers.CharField(min_length=5, max_length=1000)


class WorkOrderSerializer(serializers.ModelSerializer):
    run_id = serializers.UUIDField(source="run.id", read_only=True)

    class Meta:
        model = WorkOrder
        fields = [
            "id", "work_order_number", "run_id", "title", "building", "room_or_zone",
            "category", "priority", "assigned_to_name", "assigned_to_email",
            "sla_target_minutes", "safety_notes", "action_items", "status",
            "email_status", "provider_message_id", "created_at",
        ]
