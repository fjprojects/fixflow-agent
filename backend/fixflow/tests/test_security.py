"""P0 security remediation tests (SEC-02/06/20/21/22/23/25).

Resend/Gemini are mocked or unconfigured; no real email is ever sent.
"""

import datetime
import uuid
from unittest.mock import patch

from django.conf import settings as dj_settings
from django.contrib.auth.models import User
from django.core.cache import cache
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.authtoken.models import Token
from rest_framework.test import APIClient

from fixflow.models import AccountEmailVerification, AgentRun, EmailDelivery, WorkOrder

from .test_api import approve_payload, complaint_payload, create_run, get_run


def make_user(email, staff=False):
    # Unusable password: tests authenticate via force_authenticate/Token,
    # and skipping PBKDF2 keeps the suite fast.
    return User.objects.create_user(
        username=email.split("@")[0] + str(uuid.uuid4())[:6],
        email=email,
        password=None,
        is_staff=staff,
    )


class AuthAndScopingTests(TestCase):
    def setUp(self):
        cache.clear()
        self.alice = make_user("alice@campus.edu")
        self.bob = make_user("bob@campus.edu")
        self.operator = make_user("ops@campus.edu", staff=True)

    def _client_for(self, user):
        client = APIClient()
        client.force_authenticate(user=user)
        return client

    def test_reporter_sees_only_own_complaints_runs_and_work_orders(self):
        alice_client = self._client_for(self.alice)
        ops_client = self._client_for(self.operator)

        alice_run = create_run(
            alice_client, reporter_email="alice@campus.edu"
        ).json()["agent_run"]["id"]
        bob_run = create_run(
            ops_client, reporter_email="bob@campus.edu"
        ).json()["agent_run"]["id"]

        listed = alice_client.get("/api/v1/complaints/").json()
        emails_in_listings = [r["id"] for r in listed["results"]]
        self.assertEqual(len(emails_in_listings), 1, listed)

        # Object-level: bob's run is invisible (404) to alice.
        self.assertEqual(alice_client.get(f"/api/v1/agent-runs/{bob_run}/").status_code, 404)
        self.assertEqual(alice_client.get(f"/api/v1/agent-runs/{alice_run}/").status_code, 200)

        # Approve bob's run as operator; alice's work-order list stays empty.
        approved = ops_client.post(
            f"/api/v1/agent-runs/{bob_run}/approve/",
            approve_payload(send_email=False),
            format="json",
        )
        self.assertEqual(approved.status_code, 200, approved.content.decode())
        self.assertEqual(alice_client.get("/api/v1/work-orders/").json()["count"], 0)
        self.assertEqual(ops_client.get("/api/v1/work-orders/").json()["count"], 1)

    def test_operator_sees_all(self):
        ops_client = self._client_for(self.operator)
        create_run(ops_client, reporter_email="alice@campus.edu")
        create_run(ops_client, reporter_email="bob@campus.edu")
        self.assertEqual(ops_client.get("/api/v1/complaints/").json()["count"], 2)

    def test_real_token_header_authenticates(self):
        token = Token.objects.create(user=self.alice)
        ops_client = self._client_for(self.operator)
        create_run(ops_client, reporter_email="alice@campus.edu")
        create_run(ops_client, reporter_email="bob@campus.edu")

        token_client = APIClient()
        token_client.credentials(HTTP_AUTHORIZATION=f"Token {token.key}")
        listed = token_client.get("/api/v1/complaints/")
        self.assertEqual(listed.status_code, 200)
        self.assertEqual(listed.json()["count"], 1)

    def test_login_endpoint_issues_token_for_valid_credentials(self):
        self.alice.set_password("valid-test-password-123")
        self.alice.save(update_fields=["password"])

        response = APIClient().post(
            "/api/v1/auth/token/",
            {"username": self.alice.username, "password": "valid-test-password-123"},
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.content.decode())
        self.assertIn("token", response.json())
        self.assertTrue(
            Token.objects.filter(user=self.alice, key=response.json()["token"]).exists()
        )

    @override_settings(REQUIRE_AUTH=True)
    def test_anonymous_blocked_when_auth_required_but_health_open(self):
        anon = APIClient()
        self.assertEqual(anon.get("/api/v1/complaints/").status_code, 401)
        self.assertEqual(anon.get("/api/v1/work-orders/").status_code, 401)
        self.assertEqual(anon.get(f"/api/v1/agent-runs/{uuid.uuid4()}/").status_code, 401)
        self.assertEqual(anon.post("/api/v1/complaints/", complaint_payload(), format="json").status_code, 401)
        self.assertEqual(anon.get("/api/v1/health/").status_code, 200)

    @override_settings(REQUIRE_AUTH=True)
    def test_reporter_email_must_match_authenticated_user(self):
        alice_client = self._client_for(self.alice)
        mismatched = alice_client.post(
            "/api/v1/complaints/",
            complaint_payload(reporter_email="bob@campus.edu"),
            format="json",
        )
        self.assertEqual(mismatched.status_code, 403)
        self.assertEqual(mismatched.json()["error"]["code"], "PERMISSION_DENIED")

        matched = alice_client.post(
            "/api/v1/complaints/",
            complaint_payload(reporter_email="alice@campus.edu"),
            format="json",
        )
        self.assertEqual(matched.status_code, 201, matched.content.decode())


class RecipientPolicyTests(TestCase):
    def setUp(self):
        cache.clear()
        self.client = APIClient()
        self.run_id = create_run(self.client).json()["agent_run"]["id"]

    def test_external_recipient_override_rejected(self):
        response = self.client.post(
            f"/api/v1/agent-runs/{self.run_id}/approve/",
            approve_payload(
                send_email=False,
                overrides={"assigned_to_email": "ada@evil.example"},
                operator_notes="recipient change justified",
            ),
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()["error"]["code"], "VALIDATION_ERROR")
        self.assertIn("assigned_to_email", str(response.json()["error"]["details"]))
        self.assertFalse(WorkOrder.objects.exists())

    def test_recipient_change_requires_operator_reason(self):
        no_notes = self.client.post(
            f"/api/v1/agent-runs/{self.run_id}/approve/",
            approve_payload(
                send_email=False,
                overrides={"assigned_to_email": "ada.ops@campus.edu"},
                operator_notes="",
            ),
            format="json",
        )
        self.assertEqual(no_notes.status_code, 400)
        self.assertIn("operator_notes", no_notes.json()["error"]["details"])

        with_notes = self.client.post(
            f"/api/v1/agent-runs/{self.run_id}/approve/",
            approve_payload(
                send_email=False,
                overrides={"assigned_to_email": "ada.ops@campus.edu"},
                operator_notes="Roster technician is on approved leave today.",
            ),
            format="json",
        )
        self.assertEqual(with_notes.status_code, 200, with_notes.content.decode())
        self.assertEqual(WorkOrder.objects.get().assigned_to_email, "ada.ops@campus.edu")

    def test_invalid_category_override_rejected(self):
        response = self.client.post(
            f"/api/v1/agent-runs/{self.run_id}/approve/",
            approve_payload(send_email=False, overrides={"category": "MADE_UP"}),
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertFalse(WorkOrder.objects.exists())


class DuplicateGateTests(TestCase):
    def setUp(self):
        cache.clear()
        self.client = APIClient()

    def test_duplicate_counted_once_and_approval_requires_reason(self):
        first_id = create_run(self.client).json()["agent_run"]["id"]
        approved = self.client.post(
            f"/api/v1/agent-runs/{first_id}/approve/",
            approve_payload(send_email=False),
            format="json",
        )
        self.assertEqual(approved.status_code, 200, approved.content.decode())
        first_wo_number = approved.json()["final_result"]["work_order_number"]

        second_id = create_run(
            self.client,
            description="Water leaking again from the same ceiling pipe in Room 204 chemistry lab.",
        ).json()["agent_run"]["id"]
        run = get_run(self.client, second_id)
        # SEC-23: one prior incident counted once (was 2), and the match
        # is identified in the agent-run response.
        self.assertEqual(run["draft_work_order"]["duplicate_matches"], 1)
        matched = run["draft_work_order"]["duplicate_work_orders"]
        self.assertEqual(len(matched), 1)
        self.assertEqual(matched[0]["work_order_number"], first_wo_number)
        self.assertTrue(matched[0]["work_order_id"])
        self.assertEqual(matched[0]["status"], "OPEN")
        self.assertEqual(matched[0]["building"], "Science Hall B")
        self.assertEqual(matched[0]["room_or_zone"], "Room 204 - Chemistry Lab")

        # Default: rejected with 409 DUPLICATE_WORK_ORDER, no side effects.
        blocked = self.client.post(
            f"/api/v1/agent-runs/{second_id}/approve/",
            approve_payload(send_email=False, operator_notes=""),
            format="json",
        )
        self.assertEqual(blocked.status_code, 409, blocked.content.decode())
        error = blocked.json()["error"]
        self.assertEqual(error["code"], "DUPLICATE_WORK_ORDER")
        self.assertEqual(error["details"]["duplicate_matches"], 1)
        self.assertEqual(
            error["details"]["matched_work_orders"][0]["work_order_number"],
            first_wo_number,
        )
        self.assertEqual(WorkOrder.objects.count(), 1)
        self.assertEqual(get_run(self.client, second_id)["state"], "AWAITING_APPROVAL")

        # Exceptional override: non-empty explanation, recorded in audit.
        reason = "Recurrence after first repair completed this morning; second dispatch confirmed genuine."
        allowed = self.client.post(
            f"/api/v1/agent-runs/{second_id}/approve/",
            approve_payload(send_email=False, operator_notes=reason),
            format="json",
        )
        self.assertEqual(allowed.status_code, 200, allowed.content.decode())
        self.assertEqual(WorkOrder.objects.count(), 2)
        approval = allowed.json()["approval"]
        self.assertTrue(approval["duplicate_override"])
        self.assertEqual(approval["duplicate_matches"], 1)
        self.assertEqual(approval["matched_work_order_numbers"], [first_wo_number])
        self.assertEqual(approval["operator_notes"], reason)
        from fixflow.models import Approval

        self.assertEqual(Approval.objects.filter(operator_notes=reason).count(), 1)

    def test_different_category_same_room_is_not_a_duplicate(self):
        first_id = create_run(self.client).json()["agent_run"]["id"]
        approved = self.client.post(
            f"/api/v1/agent-runs/{first_id}/approve/",
            approve_payload(send_email=False),
            format="json",
        )
        self.assertEqual(approved.status_code, 200, approved.content.decode())

        # Same building/room, different trade: false positive must not block.
        second_id = create_run(
            self.client,
            category_hint="ELECTRICAL",
            description="All lights and the ceiling fan stopped working in the same lab room.",
        ).json()["agent_run"]["id"]
        run = get_run(self.client, second_id)
        self.assertEqual(run["draft_work_order"]["category"], "ELECTRICAL")
        self.assertEqual(run["draft_work_order"]["duplicate_matches"], 0)

        allowed = self.client.post(
            f"/api/v1/agent-runs/{second_id}/approve/",
            approve_payload(send_email=False, operator_notes=""),
            format="json",
        )
        self.assertEqual(allowed.status_code, 200, allowed.content.decode())
        self.assertEqual(WorkOrder.objects.count(), 2)


class ThrottleTests(TestCase):
    def setUp(self):
        cache.clear()

    def test_intake_throttle_returns_429(self):
        from rest_framework.settings import api_settings

        client = APIClient()
        with patch.dict(api_settings.DEFAULT_THROTTLE_RATES, {"intake": "2/hour"}):
            cache.clear()
            first = create_run(client)
            second = create_run(client)
            self.assertEqual(first.status_code, 201)
            self.assertEqual(second.status_code, 201)
            third = client.post("/api/v1/complaints/", complaint_payload(), format="json")
            self.assertEqual(third.status_code, 429)


class NotificationClaimReconcileTests(TestCase):
    def setUp(self):
        cache.clear()
        self.client = APIClient()
        self.run_id = create_run(self.client).json()["agent_run"]["id"]
        from fixflow.services.clients import ExternalServiceError

        with patch(
            "fixflow.services.orchestrator.ResendClient.send",
            side_effect=ExternalServiceError("Resend down"),
        ):
            failed = self.client.post(
                f"/api/v1/agent-runs/{self.run_id}/approve/",
                approve_payload(send_email=True),
                format="json",
            )
        self.assertEqual(failed.json()["state"], "FAILED")

    def test_fresh_claim_blocks_concurrent_retry(self):
        delivery = EmailDelivery.objects.get()
        delivery.status = "sending"
        delivery.claimed_at = timezone.now()
        delivery.save(update_fields=["status", "claimed_at"])

        with patch("fixflow.services.orchestrator.ResendClient.send") as mock_send:
            response = self.client.post(
                f"/api/v1/agent-runs/{self.run_id}/retry-notification/",
                {},
                format="json",
            )
        self.assertEqual(response.status_code, 409)
        mock_send.assert_not_called()

    def test_stale_claim_can_be_retaken(self):
        delivery = EmailDelivery.objects.get()
        delivery.status = "sending"
        delivery.claimed_at = timezone.now() - datetime.timedelta(minutes=5)
        delivery.save(update_fields=["status", "claimed_at"])

        with patch(
            "fixflow.services.orchestrator.ResendClient.send", return_value="re_stale"
        ) as mock_send:
            response = self.client.post(
                f"/api/v1/agent-runs/{self.run_id}/retry-notification/",
                {},
                format="json",
            )
        self.assertEqual(response.status_code, 200, response.content.decode())
        mock_send.assert_called_once()
        self.assertEqual(response.json()["state"], "COMPLETED")
        self.assertEqual(EmailDelivery.objects.get().attempts, 2)

    def test_reconciliation_reuses_recorded_provider_id_without_sending(self):
        delivery = EmailDelivery.objects.get()
        delivery.provider_message_id = "re_crashed_after_send"
        delivery.status = "sent"
        delivery.sent_at = timezone.now()
        delivery.save(update_fields=["provider_message_id", "status", "sent_at"])
        # Work order row still says failed (simulated crash before update).
        self.assertEqual(WorkOrder.objects.get().email_status, "failed")

        with patch("fixflow.services.orchestrator.ResendClient.send") as mock_send:
            response = self.client.post(
                f"/api/v1/agent-runs/{self.run_id}/retry-notification/",
                {},
                format="json",
            )
        self.assertEqual(response.status_code, 200, response.content.decode())
        mock_send.assert_not_called()
        data = response.json()
        self.assertEqual(data["state"], "COMPLETED")
        self.assertEqual(data["email_preview"]["provider_message_id"], "re_crashed_after_send")
        self.assertEqual(WorkOrder.objects.get().email_status, "sent")
        self.assertEqual(WorkOrder.objects.count(), 1)


class ProductionConfigCheckTests(TestCase):
    def test_production_check_flags_insecure_secret_and_hosts(self):
        from fixflow.checks import check_production_configuration

        with override_settings(
            DEBUG=False,
            SECRET_KEY="django-insecure-dev-only-change-me",
            ALLOWED_HOSTS=["*"],
        ):
            issues = check_production_configuration(None)
        ids = {issue.id for issue in issues}
        self.assertIn("fixflow.W002", ids)
        self.assertIn("fixflow.W003", ids)

    def test_tool_trace_contains_no_reporter_email(self):
        client = APIClient()
        run_id = create_run(client).json()["agent_run"]["id"]
        run = get_run(client, run_id)
        for tool in run["tool_executions"]:
            self.assertNotIn("reporter_email", str(tool.get("output")))



class ReporterRegistrationTests(TestCase):
    def setUp(self):
        cache.clear()

    @override_settings(RESEND_API_KEY="re_test_key", REQUIRE_AUTH=True)
    @patch("fixflow.auth_views.ResendClient.send")
    def test_registration_creates_inactive_reporter_and_verification_activates_it(self, send_email):
        captured = {}

        def capture_email(**kwargs):
            captured["body_text"] = kwargs["body_text"]
            return "resend-message-id"

        send_email.side_effect = capture_email
        registration = APIClient().post(
            "/api/v1/auth/register/",
            {
                "username": "newreporter",
                "email": "newreporter@campus.edu",
                "first_name": "New",
                "last_name": "Reporter",
                "password": "Very-Secure-Password-2026!",
                "password_confirm": "Very-Secure-Password-2026!",
            },
            format="json",
        )
        self.assertEqual(registration.status_code, 202, registration.content.decode())
        user = User.objects.get(username="newreporter")
        self.assertFalse(user.is_active)
        self.assertFalse(user.is_staff)
        self.assertFalse(user.is_superuser)
        self.assertFalse(Token.objects.filter(user=user).exists())
        self.assertTrue(AccountEmailVerification.objects.filter(user=user).exists())

        import re
        code = re.search(r"verification code is: (\d{6})", captured["body_text"]).group(1)
        verified = APIClient().post(
            "/api/v1/auth/verify-email/",
            {"email": "newreporter@campus.edu", "code": code},
            format="json",
        )
        self.assertEqual(verified.status_code, 200, verified.content.decode())
        user.refresh_from_db()
        self.assertTrue(user.is_active)
        self.assertFalse(user.is_staff)
        self.assertFalse(user.is_superuser)
        self.assertIn("token", verified.json())
        self.assertEqual(verified.json()["user"]["is_operator"], False)
        self.assertFalse(AccountEmailVerification.objects.filter(user=user).exists())

    @override_settings(RESEND_API_KEY="re_test_key", REQUIRE_AUTH=True)
    @patch("fixflow.auth_views.ResendClient.send")
    def test_incorrect_verification_code_does_not_activate_account(self, send_email):
        send_email.return_value = "resend-message-id"
        response = APIClient().post(
            "/api/v1/auth/register/",
            {
                "username": "pendingreporter",
                "email": "pendingreporter@campus.edu",
                "first_name": "Pending",
                "password": "Very-Secure-Password-2026!",
                "password_confirm": "Very-Secure-Password-2026!",
            },
            format="json",
        )
        self.assertEqual(response.status_code, 202)
        user = User.objects.get(username="pendingreporter")
        wrong = APIClient().post(
            "/api/v1/auth/verify-email/",
            {"email": user.email, "code": "000000"},
            format="json",
        )
        self.assertEqual(wrong.status_code, 400)
        user.refresh_from_db()
        self.assertFalse(user.is_active)

    @override_settings(RESEND_API_KEY="", REQUIRE_AUTH=True)
    def test_registration_fails_closed_when_resend_is_not_configured(self):
        response = APIClient().post(
            "/api/v1/auth/register/",
            {
                "username": "blockedreporter",
                "email": "blockedreporter@campus.edu",
                "first_name": "Blocked",
                "password": "Very-Secure-Password-2026!",
                "password_confirm": "Very-Secure-Password-2026!",
            },
            format="json",
        )
        self.assertEqual(response.status_code, 503)
        self.assertFalse(User.objects.filter(username="blockedreporter").exists())


class ReporterCannotApproveTests(TestCase):
    def setUp(self):
        cache.clear()
        self.reporter = make_user("reporter@campus.edu")
        self.operator = make_user("operator@campus.edu", staff=True)
        self.operator_client = APIClient()
        self.operator_client.force_authenticate(user=self.operator)
        self.run_id = create_run(
            self.operator_client,
            reporter_email="reporter@campus.edu",
        ).json()["agent_run"]["id"]

    @override_settings(REQUIRE_AUTH=True, APPROVAL_API_TOKEN="private-approval-token")
    def test_reporter_cannot_approve_even_with_approval_header(self):
        client = APIClient()
        client.force_authenticate(user=self.reporter)
        response = client.post(
            f"/api/v1/agent-runs/{self.run_id}/approve/",
            approve_payload(send_email=False),
            format="json",
            HTTP_X_APPROVAL_TOKEN="private-approval-token",
        )
        self.assertEqual(response.status_code, 403)
        self.assertFalse(WorkOrder.objects.exists())
