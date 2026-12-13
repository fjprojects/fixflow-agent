"""Authentication/authorization for the FixFlow API (SEC-02).

* Authenticated staff users (operators) see/manage everything.
* Authenticated regular users (reporters) only see their own complaints,
  runs, and work orders (object-level scoping in the viewsets).
* Anonymous access is allowed only when settings.REQUIRE_AUTH is False
  (local DEBUG/test demos). In production REQUIRE_AUTH defaults to True
  and anonymous reads return 401 - reporter PII is never exposed
  anonymously.
"""

from django.conf import settings
from rest_framework.permissions import BasePermission


class IsAuthenticatedIfRequired(BasePermission):
    def has_permission(self, request, view):
        if request.user and request.user.is_authenticated:
            return True
        return not getattr(settings, "REQUIRE_AUTH", False)


def is_operator(user):
    return bool(user and user.is_authenticated and (user.is_staff or user.is_superuser))


def scope_complaints_for_user(queryset, user):
    """Regular authenticated users only see complaints they filed."""
    if user and user.is_authenticated and not is_operator(user):
        return queryset.filter(reporter_email__iexact=user.email)
    return queryset


class IsOperatorIfRequired(BasePermission):
    """Restrict approval and dispatch actions to staff operators in production."""

    def has_permission(self, request, view):
        if not getattr(settings, "REQUIRE_AUTH", False):
            return True
        return is_operator(getattr(request, "user", None))
