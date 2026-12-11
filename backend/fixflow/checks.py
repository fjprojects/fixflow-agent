from django.conf import settings
from django.core.checks import Warning, register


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
