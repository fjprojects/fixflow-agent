"""Authentication endpoints for the FixFlow frontend."""
from rest_framework.authtoken.views import ObtainAuthToken
from rest_framework.throttling import ScopedRateThrottle


class RateLimitedObtainAuthToken(ObtainAuthToken):
    """Issue a per-user DRF token with anonymous login throttling."""

    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "auth"
