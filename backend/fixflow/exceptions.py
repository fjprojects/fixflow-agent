"""Standard error envelope (docs/API_CONTRACT.md section 1.5):

    {"error": {"code": ..., "message": ..., "details": ...}}
"""

from rest_framework import status
from rest_framework.exceptions import APIException
from rest_framework.response import Response
from rest_framework.views import exception_handler as drf_exception_handler


class ApiConflict(APIException):
    status_code = status.HTTP_409_CONFLICT
    default_code = "INVALID_STATE_TRANSITION"

    def __init__(self, detail=None, current_state=None, expected_state=None):
        self.current_state = current_state
        self.expected_state = expected_state
        super().__init__(detail=detail or self.default_detail)


class ApiDuplicate(APIException):
    """409 DUPLICATE_WORK_ORDER: an unresolved duplicate exists and no
    explicit override explanation was provided (SEC-23 enforcement)."""

    status_code = status.HTTP_409_CONFLICT
    default_code = "DUPLICATE_WORK_ORDER"

    def __init__(self, detail=None, details=None):
        self.details = details or {}
        super().__init__(detail=detail or "Duplicate work order already exists for this location.")


class ApiForbidden(APIException):
    status_code = status.HTTP_403_FORBIDDEN
    default_code = "PERMISSION_DENIED"


CODE_BY_STATUS = {
    400: "VALIDATION_ERROR",
    401: "UNAUTHORIZED",
    403: "PERMISSION_DENIED",
    404: "NOT_FOUND",
    405: "METHOD_NOT_ALLOWED",
    409: "INVALID_STATE_TRANSITION",
}


def error_response(status_code, code, message, details=None):
    return Response(
        {"error": {"code": code, "message": message, "details": details or {}}},
        status=status_code,
    )


def exception_handler(exc, context):
    response = drf_exception_handler(exc, context)
    if response is None:
        return response

    status_code = response.status_code
    if isinstance(exc, ApiDuplicate):
        return error_response(
            status_code, "DUPLICATE_WORK_ORDER", str(exc.detail), exc.details
        )
    if isinstance(exc, ApiConflict):
        return error_response(
            status_code,
            "INVALID_STATE_TRANSITION",
            str(exc.detail),
            {
                "current_state": exc.current_state,
                "expected_state": exc.expected_state,
            },
        )
    if isinstance(exc, ApiForbidden):
        return error_response(status_code, "PERMISSION_DENIED", str(exc.detail))

    data = response.data
    if isinstance(data, dict) and "detail" in data and len(data) == 1:
        message = str(data["detail"])
        details = {}
    elif isinstance(data, dict):
        message = "Request validation failed. Please review the details."
        details = {
            key: [str(item) for item in value] if isinstance(value, list) else str(value)
            for key, value in data.items()
        }
    else:
        message = str(data)
        details = {}
    code = CODE_BY_STATUS.get(status_code, f"HTTP_{status_code}")
    return error_response(status_code, code, message, details)
