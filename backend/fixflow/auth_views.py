"""Authentication endpoints for operator login and verified reporter signup."""

import secrets
import uuid
from datetime import timedelta

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.hashers import check_password, make_password
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.utils import timezone
from rest_framework import serializers, status
from rest_framework.authtoken.models import Token
from rest_framework.authtoken.views import ObtainAuthToken
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from .models import AccountEmailVerification
from .services.clients import ExternalServiceError, ResendClient


User = get_user_model()


def public_user_data(user):
    """Return only safe identity and role fields; never expose password data."""
    return {
        "id": user.pk,
        "username": user.get_username(),
        "email": user.email,
        "first_name": user.first_name,
        "last_name": user.last_name,
        "is_operator": bool(user.is_staff or user.is_superuser),
    }


class ReporterRegistrationSerializer(serializers.Serializer):
    """Only creates ordinary reporter accounts; privilege fields are not accepted."""

    username = serializers.CharField(min_length=3, max_length=150)
    email = serializers.EmailField(max_length=254)
    first_name = serializers.CharField(max_length=150)
    last_name = serializers.CharField(max_length=150, required=False, allow_blank=True)
    password = serializers.CharField(min_length=10, max_length=128, write_only=True, trim_whitespace=False)
    password_confirm = serializers.CharField(min_length=10, max_length=128, write_only=True, trim_whitespace=False)

    def validate(self, attrs):
        username = attrs["username"].strip()
        email = attrs["email"].strip().lower()

        if User.objects.filter(username__iexact=username).exists():
            raise serializers.ValidationError({"username": "This username is already in use."})
        if User.objects.filter(email__iexact=email).exists():
            raise serializers.ValidationError({"email": "An account with this email already exists."})
        if attrs["password"] != attrs["password_confirm"]:
            raise serializers.ValidationError({"password_confirm": "Passwords do not match."})

        candidate = User(
            username=username,
            email=email,
            first_name=attrs["first_name"].strip(),
            last_name=attrs.get("last_name", "").strip(),
        )
        try:
            validate_password(attrs["password"], user=candidate)
        except DjangoValidationError as exc:
            raise serializers.ValidationError({"password": list(exc.messages)}) from exc

        attrs["username"] = username
        attrs["email"] = email
        attrs["first_name"] = candidate.first_name
        attrs["last_name"] = candidate.last_name
        return attrs


class VerifyEmailSerializer(serializers.Serializer):
    email = serializers.EmailField()
    code = serializers.RegexField(regex=r"^\d{6}$", max_length=6, min_length=6)


class ResendVerificationSerializer(serializers.Serializer):
    email = serializers.EmailField()


class RateLimitedObtainAuthToken(ObtainAuthToken):
    """Issue a per-user DRF token with anonymous login throttling."""

    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "auth"

    def post(self, request, *args, **kwargs):
        response = super().post(request, *args, **kwargs)
        if response.status_code != status.HTTP_200_OK:
            return response
        token = Token.objects.select_related("user").get(key=response.data["token"])
        return Response(
            {"token": token.key, "user": public_user_data(token.user)},
            status=status.HTTP_200_OK,
        )


class ReporterRegistrationView(APIView):
    """Create a non-privileged account, inactive until its email is verified."""

    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "register"

    def post(self, request):
        if not settings.RESEND_API_KEY:
            return Response(
                {
                    "error": {
                        "code": "EMAIL_VERIFICATION_UNAVAILABLE",
                        "message": "Account registration is temporarily unavailable until email verification is configured.",
                    }
                },
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        serializer = ReporterRegistrationSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        code = f"{secrets.randbelow(1_000_000):06d}"

        try:
            with transaction.atomic():
                user = User.objects.create_user(
                    username=data["username"],
                    email=data["email"],
                    first_name=data["first_name"],
                    last_name=data["last_name"],
                    password=data["password"],
                    is_active=False,
                    is_staff=False,
                    is_superuser=False,
                )
                AccountEmailVerification.objects.update_or_create(
                    user=user,
                    defaults={
                        "code_hash": make_password(code),
                        "expires_at": timezone.now() + timedelta(minutes=10),
                        "attempts": 0,
                    },
                )
                ResendClient().send(
                    to=[user.email],
                    subject="Verify your FixFlow Agent account",
                    body_text=(
                        f"Hello {user.first_name},\n\n"
                        f"Your FixFlow Agent verification code is: {code}\n\n"
                        "This code expires in 10 minutes. If you did not request this account, ignore this email."
                    ),
                    idempotency_key=f"fixflow-signup-{user.pk}-{uuid.uuid4()}",
                )
        except ExternalServiceError:
            return Response(
                {
                    "error": {
                        "code": "VERIFICATION_EMAIL_FAILED",
                        "message": "We could not send the verification email. Please try again.",
                    }
                },
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        return Response(
            {"detail": "Verification code sent. Enter the 6-digit code from your email to activate your account."},
            status=status.HTTP_202_ACCEPTED,
        )


class VerifyReporterEmailView(APIView):
    """Verify the mailbox, activate a reporter account, and issue its login token."""

    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "verify_email"

    def post(self, request):
        serializer = VerifyEmailSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        email = serializer.validated_data["email"].strip().lower()
        code = serializer.validated_data["code"]

        verification = (
            AccountEmailVerification.objects
            .select_related("user")
            .filter(user__email__iexact=email, user__is_active=False)
            .first()
        )
        if verification is None:
            return Response(
                {"error": {"code": "INVALID_VERIFICATION", "message": "No pending account verification was found."}},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if verification.expires_at <= timezone.now():
            verification.delete()
            return Response(
                {"error": {"code": "VERIFICATION_EXPIRED", "message": "The verification code expired. Start registration again."}},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if verification.attempts >= 5:
            verification.delete()
            return Response(
                {"error": {"code": "TOO_MANY_ATTEMPTS", "message": "Too many incorrect codes. Start registration again."}},
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )

        if not check_password(code, verification.code_hash):
            verification.attempts += 1
            verification.save(update_fields=["attempts"])
            return Response(
                {"error": {"code": "INVALID_VERIFICATION", "message": "That verification code is not correct."}},
                status=status.HTTP_400_BAD_REQUEST,
            )

        user = verification.user
        user.is_active = True
        user.is_staff = False
        user.is_superuser = False
        user.save(update_fields=["is_active", "is_staff", "is_superuser"])
        verification.delete()
        token, _ = Token.objects.get_or_create(user=user)
        return Response(
            {"token": token.key, "user": public_user_data(user)},
            status=status.HTTP_200_OK,
        )



class ResendReporterVerificationView(APIView):
    """Resend a one-time code without disclosing whether an email has an account."""

    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "verify_email"

    def post(self, request):
        serializer = ResendVerificationSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        if not settings.RESEND_API_KEY:
            return Response(
                {"error": {"code": "EMAIL_VERIFICATION_UNAVAILABLE", "message": "Email verification is not configured yet."}},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        email = serializer.validated_data["email"].strip().lower()
        user = User.objects.filter(email__iexact=email, is_active=False).first()
        if user:
            code = f"{secrets.randbelow(1_000_000):06d}"
            AccountEmailVerification.objects.update_or_create(
                user=user,
                defaults={
                    "code_hash": make_password(code),
                    "expires_at": timezone.now() + timedelta(minutes=10),
                    "attempts": 0,
                },
            )
            try:
                ResendClient().send(
                    to=[user.email],
                    subject="Your new FixFlow Agent verification code",
                    body_text=(
                        f"Hello {user.first_name},\\n\\n"
                        f"Your new FixFlow Agent verification code is: {code}\\n\\n"
                        "This code expires in 10 minutes. If you did not request it, ignore this email."
                    ),
                    idempotency_key=f"fixflow-resend-{user.pk}-{uuid.uuid4()}",
                )
            except ExternalServiceError:
                return Response(
                    {"error": {"code": "VERIFICATION_EMAIL_FAILED", "message": "We could not send the verification email. Please try again."}},
                    status=status.HTTP_503_SERVICE_UNAVAILABLE,
                )

        return Response(
            {"detail": "If the account is awaiting verification, a new code has been sent."},
            status=status.HTTP_202_ACCEPTED,
        )
