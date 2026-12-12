"""Rate throttles (SEC-06/SEC-22), keyed by user when authenticated."""

from rest_framework.throttling import SimpleRateThrottle


class _ActorThrottle(SimpleRateThrottle):
    def get_cache_key(self, request, view):
        if request.user and request.user.is_authenticated:
            ident = f"user-{request.user.pk}"
        else:
            ident = self.get_ident(request)
        return self.cache_format % {"scope": self.scope, "ident": ident}


class IntakeThrottle(_ActorThrottle):
    """Caps complaint creation (bound Gemini spend) per actor/IP."""

    scope = "intake"


class ApprovalThrottle(_ActorThrottle):
    """Caps approval actions (bound Resend spend) per actor/IP."""

    scope = "approval"
