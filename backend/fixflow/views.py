import hmac
import logging

from django.conf import settings
from django.db import connection
from django.utils import timezone
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.views import APIView

from .enums import AgentState
from .exceptions import ApiConflict, ApiForbidden, error_response
from .models import AgentRun, Complaint, IdempotencyRecord, WorkOrder
from .serializers import (
    AgentRunMiniSerializer,
    AgentRunSerializer,
    ApproveSerializer,
    ComplaintListSerializer,
    ComplaintSerializer,
    RejectSerializer,
    WorkOrderSerializer,
)
from .permissions import IsAuthenticatedIfRequired, IsOperatorIfRequired, is_operator, scope_complaints_for_user
from .services import orchestrator
from .throttles import ApprovalThrottle, IntakeThrottle

logger = logging.getLogger("fixflow.api")


def _check_approval_token(request):
    """Guard every mutating approval action (approve/reject/retry-notification).

    * Token configured -> matching X-Approval-Token header required.
    * No token + open access not allowed (production default when
      DJANGO_DEBUG=false) -> refuse outright (403): approval endpoints
      can never be silently open in production.
    * No token + open allowed (local demo default) -> allowed; the
      frontend contract sends no credentials.
    """
    token = getattr(settings, "APPROVAL_API_TOKEN", "")
    if token:
        supplied = request.headers.get("X-Approval-Token", "")
        if not hmac.compare_digest(supplied, token):
            raise ApiForbidden("A valid X-Approval-Token header is required for this endpoint.")
        return
    if not getattr(settings, "APPROVAL_OPEN_ALLOWED", True):
        raise ApiForbidden(
            "Approval endpoints require APPROVAL_API_TOKEN to be configured "
            "in production deployments."
        )


def _invalid_transition(run, expected):
    return ApiConflict(
        detail=f"Run cannot perform this action while in state {run.state}.",
        current_state=run.state,
        expected_state=expected,
    )


class HealthView(APIView):
    permission_classes = []

    def get(self, request):
        try:
            with connection.cursor() as cursor:
                cursor.execute("SELECT 1")
                cursor.fetchone()
            database_status = "ok"
        except Exception:
            database_status = "error"
        from .services.clients import GeminiPlanner, ResendClient

        return Response(
            {
                "status": "ok" if database_status == "ok" else "degraded",
                "service": "fixflow-backend",
                "timestamp": timezone.now().strftime("%Y-%m-%dT%H:%M:%SZ"),
                "dependencies": {
                    "database": database_status,
                    "gemini": "configured" if GeminiPlanner().is_configured() else "not_configured",
                    "resend": "configured" if ResendClient().is_configured() else "not_configured",
                },
            },
            status=status.HTTP_200_OK if database_status == "ok" else status.HTTP_503_SERVICE_UNAVAILABLE,
        )


class ComplaintViewSet(mixins.CreateModelMixin, mixins.ListModelMixin, viewsets.GenericViewSet):
    queryset = Complaint.objects.prefetch_related("agent_runs").all()
    permission_classes = [IsAuthenticatedIfRequired]

    def get_throttles(self):
        if self.action == "create":
            return [IntakeThrottle()]
        return super().get_throttles()

    def get_queryset(self):
        # Object-level scoping: authenticated reporters see only their own.
        return scope_complaints_for_user(super().get_queryset(), self.request.user)

    def get_serializer_class(self):
        if self.action == "list":
            return ComplaintListSerializer
        return ComplaintSerializer

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        if getattr(settings, "REQUIRE_AUTH", False) and request.user.is_authenticated:
            # Authenticated creation is bound to the caller's identity:
            # you cannot file a complaint as someone else's email.
            if serializer.validated_data["reporter_email"].lower() != (
                request.user.email or ""
            ).lower():
                raise ApiForbidden(
                    "reporter_email must match the authenticated user's email."
                )
        complaint = serializer.save()
        run = AgentRun.objects.create(complaint=complaint, state=AgentState.RECEIVED)
        logger.info("complaint received complaint_id=%s run_id=%s", complaint.id, run.id)
        # Execute planning + read-only tools synchronously so the first
        # poll already carries the real plan/tool trace. (The run passes
        # through RECEIVED -> PLANNING -> EXECUTING_TOOLS -> DRAFT_READY
        # -> AWAITING_APPROVAL during this call.)
        orchestrator.run_agent(run)
        run.refresh_from_db()
        return Response(
            {
                "complaint": ComplaintSerializer(complaint).data,
                "agent_run": AgentRunMiniSerializer(run).data,
            },
            status=status.HTTP_201_CREATED,
        )

    def list(self, request, *args, **kwargs):
        queryset = self.get_queryset()
        state = request.query_params.get("state")
        if state:
            queryset = queryset.filter(agent_runs__state=state).distinct()
        page = self.paginate_queryset(queryset)
        if page is not None:
            serializer = self.get_serializer(page, many=True)
            return self.get_paginated_response(serializer.data)
        serializer = self.get_serializer(queryset, many=True)
        return Response(serializer.data)


class AgentRunViewSet(mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    queryset = AgentRun.objects.select_related("complaint").all()
    serializer_class = AgentRunSerializer
    lookup_field = "pk"
    permission_classes = [IsAuthenticatedIfRequired]

    def get_permissions(self):
        if self.action in ("approve", "reject", "retry_notification", "retry"):
            return [IsAuthenticatedIfRequired(), IsOperatorIfRequired()]
        return super().get_permissions()

    def get_throttles(self):
        if self.action in ("approve", "reject", "retry_notification", "retry"):
            return [ApprovalThrottle()]
        return super().get_throttles()

    def get_queryset(self):
        queryset = super().get_queryset()
        user = self.request.user
        if user and user.is_authenticated and not is_operator(user):
            queryset = queryset.filter(complaint__reporter_email__iexact=user.email)
        return queryset

    def retrieve(self, request, *args, **kwargs):
        return Response(AgentRunSerializer(self.get_object()).data)

    @action(detail=True, methods=["post"])
    def approve(self, request, pk=None):
        _check_approval_token(request)
        run = self.get_object()
        idempotency_key = (request.headers.get("Idempotency-Key") or "").strip()[:128]

        # Replay: same key for this run returns the stored snapshot and
        # never re-creates work orders or re-sends email.
        if idempotency_key:
            record = IdempotencyRecord.objects.filter(
                run=run, endpoint="approve", key=idempotency_key
            ).first()
            if record is not None:
                return Response(record.response, status=record.status_code)

        serializer = ApproveSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        if run.state != AgentState.AWAITING_APPROVAL:
            raise _invalid_transition(run, AgentState.AWAITING_APPROVAL)

        # SEC-23 duplicate enforcement lives in the orchestrator's
        # approval transaction (409 DUPLICATE_WORK_ORDER, category-aware,
        # lock-serialized). SEC-06: changing the email recipient away
        # from the roster assignee still needs an explicit reason here.
        draft = run.draft_work_order or {}
        operator_notes = (data.get("operator_notes") or "").strip()
        notes_errors = []
        override_email = (data.get("overrides") or {}).get("assigned_to_email")
        if (
            override_email
            and override_email.lower() != (draft.get("assigned_to_email") or "").lower()
            and not operator_notes
        ):
            notes_errors.append(
                "Changing the assigned technician email requires an explicit "
                "reason in operator_notes."
            )
        if notes_errors:
            return error_response(
                status.HTTP_400_BAD_REQUEST,
                "VALIDATION_ERROR",
                "Explicit operator justification is required for this approval.",
                {"operator_notes": notes_errors},
            )

        updated = orchestrator.execute_approved_run(
            run,
            approved_by=data["approved_by"],
            send_email=data["send_email"],
            overrides=data.get("overrides") or {},
            operator_notes=data.get("operator_notes") or "",
        )
        payload = AgentRunSerializer(updated).data
        if idempotency_key:
            IdempotencyRecord.objects.create(
                run=updated, endpoint="approve", key=idempotency_key,
                status_code=status.HTTP_200_OK, response=payload,
            )
        return Response(payload, status=status.HTTP_200_OK)

    @action(detail=True, methods=["post"])
    def reject(self, request, pk=None):
        _check_approval_token(request)
        run = self.get_object()
        serializer = RejectSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        if run.state != AgentState.AWAITING_APPROVAL:
            raise _invalid_transition(run, AgentState.AWAITING_APPROVAL)
        decided_by = data.get("rejected_by") or "Facilities Duty Manager"
        updated = orchestrator.reject_run(run, decided_by, data["reason"])
        return Response(AgentRunSerializer(updated).data, status=status.HTTP_200_OK)

    @action(detail=True, methods=["post"], url_path="retry-notification")
    def retry_notification(self, request, pk=None):
        """Notification-only retry: resends the approved email for an
        already-persisted work order. Never recreates the work order.
        Supports Idempotency-Key replay like approve."""
        _check_approval_token(request)
        run = self.get_object()
        idempotency_key = (request.headers.get("Idempotency-Key") or "").strip()[:128]
        if idempotency_key:
            record = IdempotencyRecord.objects.filter(
                run=run, endpoint="retry-notification", key=idempotency_key
            ).first()
            if record is not None:
                return Response(record.response, status=record.status_code)
        logger.info("notification retry requested run_id=%s", run.id)
        updated = orchestrator.retry_notification(run)
        payload = AgentRunSerializer(updated).data
        if idempotency_key:
            IdempotencyRecord.objects.create(
                run=updated, endpoint="retry-notification", key=idempotency_key,
                status_code=status.HTTP_200_OK, response=payload,
            )
        return Response(payload, status=status.HTTP_200_OK)

    @action(detail=True, methods=["post"])
    def retry(self, request, pk=None):
        run = self.get_object()
        if run.state != AgentState.FAILED:
            raise _invalid_transition(run, AgentState.FAILED)
        logger.info("run retry requested run_id=%s", run.id)
        work_order = WorkOrder.objects.filter(run=run).first()
        if work_order is not None:
            _check_approval_token(request)
            # A persisted work order must never be deleted/recreated by a
            # retry: notification-only recovery when email failed, else 409.
            from .enums import EmailDispatchStatus

            if work_order.email_status == EmailDispatchStatus.FAILED.value:
                updated = orchestrator.retry_notification(run)
            else:
                raise _invalid_transition(run, AgentState.FAILED)
        else:
            updated = orchestrator.reset_run_for_retry(run)
        return Response(AgentRunSerializer(updated).data, status=status.HTTP_200_OK)


class WorkOrderViewSet(mixins.ListModelMixin, viewsets.GenericViewSet):
    queryset = WorkOrder.objects.select_related("run").all()
    serializer_class = WorkOrderSerializer
    permission_classes = [IsAuthenticatedIfRequired]

    def get_queryset(self):
        queryset = super().get_queryset()
        user = self.request.user
        if user and user.is_authenticated and not is_operator(user):
            queryset = queryset.filter(
                run__complaint__reporter_email__iexact=user.email
            )
        return queryset
