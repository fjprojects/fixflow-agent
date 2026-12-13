from django.conf import settings
from django.core.checks import Warning, register


@register
def check_production_configuration(app_configs, **kwargs):
    """SEC-21: warn on insecure production configuration."""
    errors = []
    if settings.DEBUG:
        return errors
    if settings.SECRET_KEY in ("", "django-insecure-dev-only-change-me"):
        errors.append(
            Warning(
                "DJANGO_SECRET_KEY is unset or uses the development fallback "
                "while DEBUG is off. Set a long random secret.",
                id="fixflow.W002",
            )
        )
    if not settings.ALLOWED_HOSTS or "*" in settings.ALLOWED_HOSTS:
        errors.append(
            Warning(
                "DJANGO_ALLOWED_HOSTS must list explicit hosts in production "
                "(empty or '*' is not acceptable).",
                id="fixflow.W003",
            )
        )
    return errors


@register
def check_approval_endpoint_security(app_configs, **kwargs):
    """Warn when approval endpoints would be reachable without a token.

    Runtime enforcement lives in views._check_approval_token (requests are
    refused when APPROVAL_OPEN_ALLOWED is False and no token is set); this
    check surfaces the same misconfiguration at deploy/check time.
    """
    errors = []
    if (
        not settings.DEBUG
        and getattr(settings, "APPROVAL_OPEN_ALLOWED", True)
        and not getattr(settings, "APPROVAL_API_TOKEN", "")
    ):
        errors.append(
            Warning(
                "Approval endpoints are reachable without authentication "
                "(DEBUG is off but FIXFLOW_ALLOW_OPEN_APPROVAL_ENDPOINTS "
                "allows open access and no APPROVAL_API_TOKEN is set). "
                "Set APPROVAL_API_TOKEN for production deployments.",
                id="fixflow.W001",
            )
        )
    return errors
