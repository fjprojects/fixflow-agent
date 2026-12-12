from django.urls import path
from rest_framework.routers import DefaultRouter

from .views import AgentRunViewSet, ComplaintViewSet, HealthView, WorkOrderViewSet

router = DefaultRouter(trailing_slash=True)
router.register("complaints", ComplaintViewSet, basename="complaint")
router.register("agent-runs", AgentRunViewSet, basename="agent-run")
router.register("work-orders", WorkOrderViewSet, basename="work-order")

urlpatterns = [
    path("health/", HealthView.as_view(), name="health"),
    *router.urls,
]
