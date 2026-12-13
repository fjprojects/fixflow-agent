from django.urls import path
from rest_framework.routers import DefaultRouter

from .auth_views import (\n    RateLimitedObtainAuthToken,\n    ReporterRegistrationView,
    ResendReporterVerificationView,\n    VerifyReporterEmailView,\n)

from .views import AgentRunViewSet, ComplaintViewSet, HealthView, WorkOrderViewSet

router = DefaultRouter(trailing_slash=True)
router.register("complaints", ComplaintViewSet, basename="complaint")
router.register("agent-runs", AgentRunViewSet, basename="agent-run")
router.register("work-orders", WorkOrderViewSet, basename="work-order")

urlpatterns = [
    path("auth/token/", RateLimitedObtainAuthToken.as_view(), name="api-token-auth"),
    path("auth/register/", ReporterRegistrationView.as_view(), name="api-register"),
    path("auth/verify-email/", VerifyReporterEmailView.as_view(), name="api-verify-email"),
    path("auth/resend-verification/", ResendReporterVerificationView.as_view(), name="api-resend-verification"),
    path("health/", HealthView.as_view(), name="health"),
    *router.urls,
]
