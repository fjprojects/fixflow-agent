"""API + agent workflow tests. Gemini and Resend are always mocked/pa​tched;
no real email is ever sent and no real Gemini call is made in tests."""

import uuid
from unittest.mock import patch

from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from fixflow.models import AgentRun, EmailDelivery, WorkOrder


def complaint_payload(**overrides):
    payload = {
        "reporter_name": "Dr. Maya Lin",
        "reporter_email": "mlin@campus.edu",
        "building": "Science Hall B",
        "room_or_zone": "Room 204 - Chemistry Lab",
        "category_hint": "PLUMBING",
        "urgency_hint": "HIGH",
        "description": (
            "Water leaking steadily from ceiling pipe above fume hood #3; "
            "pooling near electrical outlet."
        ),
    }
    payload.update(overrides)
    return payload


def create_run(client, **overrides):
    response = client.post("/api/v1/complaints/", complaint_payload(**overrides), format="json")
    assert response.status_code == 201, response.content.decode()
    return response


def get_run(client, run_id):
    response = client.get(f"/api/v1/agent-runs/{run_id}/")
    assert response.status_code == 200, response.content.decode()
    return response.json()


def approve_payload(**overrides):
    payload = {
        "approved_by": "Facilities Duty Manager",
        "send_email": False,
        "overrides": {},
        "operator_notes": "Confirmed with lab coordinator.",
    }
    payload.update(overrides)
    return payload


@override_settings(GEMINI_API_KEY="", RESEND_API_KEY="RESEND_TEST_KEY", RESEND_FROM_EMAIL="test@fixflow.local")
class HealthAndComplaintTests(TestCase):
    def setUp(self):
        self.client = APIClient()

    def test_health(self):
        response = self.client.get("/api/v1/health/")
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data["service"], "fixflow-backend")
        self.assertEqual(data["dependencies"]["database"], "ok")
        # No Gemini key in tests -> deterministic fallback is honest about it.
        self.assertEqual(data["dependencies"]["gemini"], "not_configured")

    def test_create_complaint_reaches_awaiting_approval_with_real_trace(self):
        response = create_run(self.client)
        data = response.json()
        self.assertEqual(data["agent_run"]["state"], "AWAITING_APPROVAL")
        run_id = data["agent_run"]["id"]

        run = get_run(self.client, run_id)
        self.assertEqual(run["state"], "AWAITING_APPROVAL")
        self.assertIsNone(run["approval"])
        self.assertIsNone(run["final_result"])
        self.assertEqual(run["email_preview"]["status"], "not_sent")
        self.assertIsNone(run["email_preview"]["provider_message_id"])

        # Real, recorded tool executions - never fabricated.
        tool_names = [t["tool_name"] for t in run["tool_executions"]]
        self.assertIn("lookup_building_zone", tool_names)
        self.assertIn("search_existing_complaints", tool_names)
        self.assertIn("check_open_work_orders", tool_names)
        self.assertIn("find_on_call_technician", tool_names)
        for tool in run["tool_executions"]:
            self.assertEqual(tool["status"], "completed", tool)
            self.assertIsNotNone(tool["duration_ms"])

        self.assertTrue(run["plan"])
        self.assertTrue(all(s["status"] == "completed" for s in run["plan"]))

        draft = run["draft_work_order"]
        self.assertEqual(draft["priority"], "EMERGENCY")  # water + electrical escalates
        self.assertEqual(draft["sla_target_minutes"], 30)
        self.assertEqual(draft["assigned_to_email"], "mvance-facilities@campus.edu")

        # Nothing persisted/sent before approval.
        self.assertFalse(WorkOrder.objects.exists())
        self.assertFalse(EmailDelivery.objects.exists())

    def test_validation_errors_use_standard_envelope(self):
        bad = complaint_payload(reporter_email="not-an-email", description="tiny")
        del bad["reporter_name"]
        response = self.client.post("/api/v1/complaints/", bad, format="json")
        self.assertEqual(response.status_code, 400)
        error = response.json()["error"]
        self.assertEqual(error["code"], "VALIDATION_ERROR")
        self.assertIn("reporter_email", error["details"])

    def test_missing_information_rejected(self):
        response = self.client.post("/api/v1/complaints/", {}, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()["error"]["code"], "VALIDATION_ERROR")

    def test_get_unknown_run_is_404_envelope(self):
        response = self.client.get(f"/api/v1/agent-runs/{uuid.uuid4()}/")
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.json()["error"]["code"], "NOT_FOUND")

    def test_list_complaints_shape_and_state_filter(self):
        create_run(self.client)
        response = self.client.get("/api/v1/complaints/?limit=25")
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertGreaterEqual(data["count"], 1)
        self.assertEqual(data["results"][0]["latest_run"]["state"], "AWAITING_APPROVAL")

        filtered = self.client.get("/api/v1/complaints/?state=COMPLETED")
        self.assertEqual(filtered.json()["count"], 0)

    def test_malayalam_complaint_is_classified(self):
        payload = complaint_payload(
            category_hint="OTHER",
            urgency_hint="MEDIUM",
            description="Room 204-il vellam chorunnu, pipe-leak അടിയന്തരമാണ്, വെള്ളം ചോർച്ച കൂടുതലാണ്.",
        )
        # Malayalam: water is leaking, it is urgent.
        payload["description"] = (
            "ബാത്ത്റൂമിൽ വെള്ളം ചോർച്ചയുണ്ട്, പൈപ്പ് പൊട്ടി, ഇത് വളരെ അടിയന്തരമാണ്"
        )
        response = create_run(self.client, **{k: v for k, v in payload.items()})
        run = get_run(self.client, response.json()["agent_run"]["id"])
        self.assertEqual(run["draft_work_order"]["category"], "PLUMBING")
        self.assertEqual(run["draft_work_order"]["priority"], "EMERGENCY")

    def test_urgent_keywords_escalate_priority(self):
        response = create_run(
            self.client,
            urgency_hint="LOW",
            description="Fire alarm keeps ringing and there is smoke near the panel. Emergency!",
        )
        run = get_run(self.client, response.json()["agent_run"]["id"])
        self.assertEqual(run["draft_work_order"]["priority"], "EMERGENCY")

    def test_duplicate_detection_against_completed_work_order(self):
        first = create_run(self.client)
        first_id = first.json()["agent_run"]["id"]
        approved = self.client.post(
            f"/api/v1/agent-runs/{first_id}/approve/",
            approve_payload(send_email=False),
            format="json",
        )
        self.assertEqual(approved.status_code, 200)

        second = create_run(
            self.client,
            description="Water leaking again from the same ceiling pipe in Room 204 chemistry lab.",
        )
        run = get_run(self.client, second.json()["agent_run"]["id"])
        tool = next(t for t in run["tool_executions"] if t["tool_name"] == "check_open_work_orders")
        self.assertGreaterEqual(tool["output"]["open_matches"], 1)
        # Both duplicate-search tools expose open_matches for timeline consumers.
        search = next(
            t for t in run["tool_executions"] if t["tool_name"] == "search_existing_complaints"
        )
        self.assertGreaterEqual(search["output"]["open_matches"], 1)
        self.assertEqual(search["output"]["open_matches"], search["output"]["match_count"])
        # SEC-23: overlapping queries count the incident once, and the
        # matching work order is identified on the draft.
        self.assertEqual(run["draft_work_order"]["duplicate_matches"], 1)
        self.assertEqual(len(run["draft_work_order"]["duplicate_work_orders"]), 1)
        self.assertGreaterEqual(run["draft_work_order"]["duplicate_matches"], 1)


class ApprovalWorkflowTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.run_id = create_run(self.client).json()["agent_run"]["id"]

    def test_approve_without_email(self):
        with patch("fixflow.services.orchestrator.ResendClient.send") as mock_send:
            response = self.client.post(
                f"/api/v1/agent-runs/{self.run_id}/approve/",
                approve_payload(send_email=False),
                format="json",
            )
        self.assertEqual(response.status_code, 200, response.content.decode())
        mock_send.assert_not_called()

        data = response.json()
        self.assertEqual(data["state"], "COMPLETED")
        self.assertEqual(data["approval"]["decision"], "APPROVED")
        self.assertFalse(data["approval"]["send_email_authorized"])
        self.assertEqual(data["email_preview"]["status"], "skipped_by_user")
        self.assertEqual(data["final_result"]["email_status"], "skipped_by_user")
        self.assertTrue(data["final_result"]["work_order_number"].startswith("WO-"))
        self.assertTrue(all(c["passed"] for c in data["verification"]["checks"]))

        self.assertEqual(WorkOrder.objects.count(), 1)
        orders = self.client.get("/api/v1/work-orders/")
        self.assertEqual(orders.json()["count"], 1)
        self.assertEqual(orders.json()["results"][0]["email_status"], "skipped_by_user")

    def test_approve_with_email_uses_real_provider_result(self):
        with patch(
            "fixflow.services.orchestrator.ResendClient.send", return_value="re_test_123"
        ) as mock_send:
            response = self.client.post(
                f"/api/v1/agent-runs/{self.run_id}/approve/",
                approve_payload(send_email=True),
                format="json",
            )
        self.assertEqual(response.status_code, 200, response.content.decode())
        mock_send.assert_called_once()
        data = response.json()
        self.assertEqual(data["state"], "COMPLETED")
        self.assertEqual(data["email_preview"]["status"], "sent")
        self.assertEqual(data["email_preview"]["provider_message_id"], "re_test_123")
        self.assertEqual(data["final_result"]["email_status"], "sent")
        email_check = next(
            c for c in data["verification"]["checks"] if c["name"] == "email_dispatch_verified"
        )
        self.assertTrue(email_check["passed"])
        self.assertIn("re_test_123", email_check["detail"])
        delivery = EmailDelivery.objects.get()
        self.assertEqual(delivery.status, "sent")
        self.assertEqual(delivery.provider_message_id, "re_test_123")

    def test_email_failure_is_reported_honestly_not_as_sent(self):
        from fixflow.services.clients import ExternalServiceError

        with patch(
            "fixflow.services.orchestrator.ResendClient.send",
            side_effect=ExternalServiceError("Resend returned HTTP 500"),
        ):
            response = self.client.post(
                f"/api/v1/agent-runs/{self.run_id}/approve/",
                approve_payload(send_email=True),
                format="json",
            )
        self.assertEqual(response.status_code, 200, response.content.decode())
        data = response.json()
        # A failed required check must NEVER be COMPLETED: the run is
        # FAILED (partial failure) while the work order is preserved.
        self.assertEqual(data["state"], "FAILED")
        self.assertEqual(data["error"]["code"], "EMAIL_DISPATCH_FAILED")
        self.assertTrue(data["error"]["details"]["notification_retry_available"])
        self.assertEqual(data["final_result"]["email_status"], "failed")
        self.assertTrue(data["final_result"]["work_order_number"].startswith("WO-"))
        self.assertIn("only partially complete", data["final_result"]["summary"])
        self.assertEqual(data["email_preview"]["status"], "failed")
        self.assertIsNone(data["email_preview"]["provider_message_id"])
        email_check = next(
            c for c in data["verification"]["checks"] if c["name"] == "email_dispatch_verified"
        )
        self.assertFalse(email_check["passed"])
        self.assertEqual(data["verification"]["status"], "failed")
        self.assertEqual(WorkOrder.objects.count(), 1)

    def _approve_with_failing_email(self):
        from fixflow.services.clients import ExternalServiceError

        with patch(
            "fixflow.services.orchestrator.ResendClient.send",
            side_effect=ExternalServiceError("Resend returned HTTP 500"),
        ):
            response = self.client.post(
                f"/api/v1/agent-runs/{self.run_id}/approve/",
                approve_payload(send_email=True),
                format="json",
            )
        self.assertEqual(response.status_code, 200, response.content.decode())
        self.assertEqual(response.json()["state"], "FAILED")
        return response.json()

    def test_notification_retry_recovers_without_recreating_work_order(self):
        failed = self._approve_with_failing_email()
        original_wo = WorkOrder.objects.get()
        self.assertEqual(original_wo.email_status, "failed")

        with patch(
            "fixflow.services.orchestrator.ResendClient.send", return_value="re_recovered"
        ) as mock_send:
            response = self.client.post(
                f"/api/v1/agent-runs/{self.run_id}/retry-notification/",
                {},
                format="json",
            )
        self.assertEqual(response.status_code, 200, response.content.decode())
        mock_send.assert_called_once()
        data = response.json()
        self.assertEqual(data["state"], "COMPLETED")
        self.assertIsNone(data["error"])
        self.assertEqual(data["verification"]["status"], "passed")
        self.assertEqual(data["email_preview"]["status"], "sent")
        self.assertEqual(data["email_preview"]["provider_message_id"], "re_recovered")
        self.assertEqual(data["final_result"]["email_status"], "sent")
        # Same work order - never deleted/recreated.
        self.assertEqual(WorkOrder.objects.count(), 1)
        recovered_wo = WorkOrder.objects.get()
        self.assertEqual(recovered_wo.pk, original_wo.pk)
        self.assertEqual(recovered_wo.work_order_number, original_wo.work_order_number)
        self.assertEqual(failed["final_result"]["work_order_number"], recovered_wo.work_order_number)
        delivery = EmailDelivery.objects.get()
        self.assertEqual(delivery.status, "sent")
        self.assertEqual(delivery.attempts, 2)

    def test_notification_retry_failure_stays_failed(self):
        self._approve_with_failing_email()
        from fixflow.services.clients import ExternalServiceError

        with patch(
            "fixflow.services.orchestrator.ResendClient.send",
            side_effect=ExternalServiceError("Resend still down"),
        ):
            response = self.client.post(
                f"/api/v1/agent-runs/{self.run_id}/retry-notification/",
                {},
                format="json",
            )
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data["state"], "FAILED")
        self.assertEqual(data["verification"]["status"], "failed")
        self.assertEqual(WorkOrder.objects.count(), 1)
        self.assertEqual(EmailDelivery.objects.get().attempts, 2)

    def test_generic_retry_branches_to_notification_only_when_wo_exists(self):
        self._approve_with_failing_email()
        original = WorkOrder.objects.get()
        with patch(
            "fixflow.services.orchestrator.ResendClient.send", return_value="re_via_retry"
        ):
            response = self.client.post(
                f"/api/v1/agent-runs/{self.run_id}/retry/", format="json"
            )
        self.assertEqual(response.status_code, 200, response.content.decode())
        self.assertEqual(response.json()["state"], "COMPLETED")
        self.assertEqual(WorkOrder.objects.get().pk, original.pk)
        self.assertEqual(WorkOrder.objects.count(), 1)

    def test_retry_notification_conflicts_on_awaiting_run(self):
        response = self.client.post(
            f"/api/v1/agent-runs/{self.run_id}/retry-notification/",
            {},
            format="json",
        )
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["error"]["code"], "INVALID_STATE_TRANSITION")

    def test_retry_notification_idempotent_replay(self):
        self._approve_with_failing_email()
        key = str(uuid.uuid4())
        with patch(
            "fixflow.services.orchestrator.ResendClient.send", return_value="re_once"
        ) as mock_send:
            first = self.client.post(
                f"/api/v1/agent-runs/{self.run_id}/retry-notification/",
                {}, format="json", HTTP_IDEMPOTENCY_KEY=key,
            )
            second = self.client.post(
                f"/api/v1/agent-runs/{self.run_id}/retry-notification/",
                {}, format="json", HTTP_IDEMPOTENCY_KEY=key,
            )
        self.assertEqual(first.status_code, 200)
        self.assertEqual(second.status_code, 200)
        mock_send.assert_called_once()
        self.assertEqual(WorkOrder.objects.count(), 1)

    @override_settings(RESEND_API_KEY="")
    def test_approve_email_without_resend_key_fails_honestly(self):
        # Real client, no patch: missing key must surface as a failed
        # dispatch (FAILED partial run), never as a fake "sent".
        response = self.client.post(
            f"/api/v1/agent-runs/{self.run_id}/approve/",
            approve_payload(send_email=True),
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.content.decode())
        data = response.json()
        self.assertEqual(data["state"], "FAILED")
        self.assertIn("RESEND_API_KEY is not configured", data["error"]["message"])
        self.assertIsNone(data["email_preview"]["provider_message_id"])
        self.assertEqual(WorkOrder.objects.count(), 1)

    @override_settings(APPROVAL_OPEN_ALLOWED=False, APPROVAL_API_TOKEN="")
    def test_production_approval_endpoints_refuse_without_token(self):
        response = self.client.post(
            f"/api/v1/agent-runs/{self.run_id}/approve/",
            approve_payload(send_email=False),
            format="json",
        )
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["error"]["code"], "PERMISSION_DENIED")
        self.assertFalse(WorkOrder.objects.exists())
        rejected = self.client.post(
            f"/api/v1/agent-runs/{self.run_id}/reject/",
            {"reason": "Production guard must block this too."},
            format="json",
        )
        self.assertEqual(rejected.status_code, 403)

    @override_settings(APPROVAL_OPEN_ALLOWED=False, APPROVAL_API_TOKEN="s3cret-token")
    def test_approval_token_required_and_accepted(self):
        wrong = self.client.post(
            f"/api/v1/agent-runs/{self.run_id}/approve/",
            approve_payload(send_email=False),
            format="json",
            HTTP_X_APPROVAL_TOKEN="wrong",
        )
        self.assertEqual(wrong.status_code, 403)
        right = self.client.post(
            f"/api/v1/agent-runs/{self.run_id}/approve/",
            approve_payload(send_email=False),
            format="json",
            HTTP_X_APPROVAL_TOKEN="s3cret-token",
        )
        self.assertEqual(right.status_code, 200, right.content.decode())
        self.assertEqual(WorkOrder.objects.count(), 1)

    def test_approve_requires_explicit_send_email_boolean(self):
        payload = approve_payload()
        del payload["send_email"]
        response = self.client.post(
            f"/api/v1/agent-runs/{self.run_id}/approve/", payload, format="json"
        )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()["error"]["code"], "VALIDATION_ERROR")
        self.assertFalse(WorkOrder.objects.exists())

    def test_approve_overrides_update_draft_sla_and_recipient(self):
        response = self.client.post(
            f"/api/v1/agent-runs/{self.run_id}/approve/",
            approve_payload(
                send_email=False,
                overrides={
                    "priority": "LOW",
                    "assigned_to_name": "Ada Ops",
                    "assigned_to_email": "ada.ops@campus.edu",
                },
            ),
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data["draft_work_order"]["priority"], "LOW")
        self.assertEqual(data["draft_work_order"]["sla_target_minutes"], 1440)
        self.assertEqual(data["email_preview"]["to"], ["ada.ops@campus.edu"])
        self.assertEqual(WorkOrder.objects.get().assigned_to_email, "ada.ops@campus.edu")

    def test_repeated_approval_with_new_key_is_conflict(self):
        first = self.client.post(
            f"/api/v1/agent-runs/{self.run_id}/approve/",
            approve_payload(send_email=False),
            format="json",
            HTTP_IDEMPOTENCY_KEY=str(uuid.uuid4()),
        )
        self.assertEqual(first.status_code, 200)
        second = self.client.post(
            f"/api/v1/agent-runs/{self.run_id}/approve/",
            approve_payload(send_email=False),
            format="json",
            HTTP_IDEMPOTENCY_KEY=str(uuid.uuid4()),
        )
        self.assertEqual(second.status_code, 409)
        self.assertEqual(second.json()["error"]["code"], "INVALID_STATE_TRANSITION")
        self.assertEqual(WorkOrder.objects.count(), 1)

    def test_idempotent_replay_does_not_duplicate_work_order_or_email(self):
        key = str(uuid.uuid4())
        with patch(
            "fixflow.services.orchestrator.ResendClient.send", return_value="re_once"
        ) as mock_send:
            first = self.client.post(
                f"/api/v1/agent-runs/{self.run_id}/approve/",
                approve_payload(send_email=True),
                format="json",
                HTTP_IDEMPOTENCY_KEY=key,
            )
            second = self.client.post(
                f"/api/v1/agent-runs/{self.run_id}/approve/",
                approve_payload(send_email=True),
                format="json",
                HTTP_IDEMPOTENCY_KEY=key,
            )
        self.assertEqual(first.status_code, 200)
        self.assertEqual(second.status_code, 200)
        self.assertEqual(
            first.json()["final_result"]["work_order_number"],
            second.json()["final_result"]["work_order_number"],
        )
        mock_send.assert_called_once()
        self.assertEqual(WorkOrder.objects.count(), 1)

    def test_reject_halts_without_side_effects(self):
        response = self.client.post(
            f"/api/v1/agent-runs/{self.run_id}/reject/",
            {"rejected_by": "Duty Manager", "reason": "Duplicate of radio dispatch already underway."},
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data["state"], "REJECTED")
        self.assertEqual(data["approval"]["decision"], "REJECTED")
        self.assertEqual(data["email_preview"]["status"], "not_sent")
        self.assertFalse(WorkOrder.objects.exists())
        self.assertFalse(EmailDelivery.objects.exists())

    def test_reject_requires_reason_and_awaiting_state(self):
        short = self.client.post(
            f"/api/v1/agent-runs/{self.run_id}/reject/",
            {"reason": "no"}, format="json",
        )
        self.assertEqual(short.status_code, 400)

        self.client.post(
            f"/api/v1/agent-runs/{self.run_id}/reject/",
            {"reason": "This draft should not be executed at all."},
            format="json",
        )
        again = self.client.post(
            f"/api/v1/agent-runs/{self.run_id}/approve/",
            approve_payload(), format="json",
        )
        self.assertEqual(again.status_code, 409)

    def test_retry_only_from_failed(self):
        response = self.client.post(f"/api/v1/agent-runs/{self.run_id}/retry/", format="json")
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["error"]["code"], "INVALID_STATE_TRANSITION")


@override_settings(GEMINI_API_KEY="test-gemini-key", RESEND_API_KEY="test-resend-key")
class GeminiPlanningTests(TestCase):
    def setUp(self):
        self.client = APIClient()

    def _gemini_payload(self, **overrides):
        payload = {
            "category": "ELECTRICAL",
            "priority": "HIGH",
            "equipment": "ceiling pipe",
            "summary_title": "Gemini suggested title for the leak",
            "safety_notes": "Gemini safety note.",
            "action_items": ["Isolate circuit", "Repair coupling"],
            "plan_steps": [
                {"title": "Assess leak", "rationale": "Water near power."},
                {"title": "Find technician", "rationale": "Match trade."},
                {"title": "Draft work order", "rationale": "For approval."},
            ],
        }
        payload.update(overrides)
        return payload

    def test_valid_gemini_output_shapes_wording_but_not_assignments(self):
        with patch(
            "fixflow.services.orchestrator.GeminiPlanner.plan",
            return_value=self._gemini_payload(),
        ):
            response = create_run(self.client)
        run = get_run(self.client, response.json()["agent_run"]["id"])
        draft = run["draft_work_order"]
        self.assertEqual(draft["title"], "Gemini suggested title for the leak")
        # Category hint PLUMBING and deterministic roster always win over LLM.
        self.assertEqual(draft["category"], "PLUMBING")
        self.assertEqual(draft["assigned_to_email"], "mvance-facilities@campus.edu")
        # Rule floor (water+electric) still escalates to EMERGENCY.
        self.assertEqual(draft["priority"], "EMERGENCY")

    def test_invalid_gemini_output_falls_back_deterministically(self):
        # The real Gemini client raises ValueError on invalid output
        # (validate_plan_payload); the orchestrator must fall back.
        with patch(
            "fixflow.services.orchestrator.GeminiPlanner.plan",
            side_effect=ValueError("Invalid Gemini output"),
        ):
            response = create_run(self.client)
        run = get_run(self.client, response.json()["agent_run"]["id"])
        self.assertEqual(run["state"], "AWAITING_APPROVAL")
        self.assertEqual(run["draft_work_order"]["category"], "PLUMBING")
        self.assertEqual(AgentRun.objects.get().extracted["plan_source"], "deterministic_fallback")

    def test_gemini_tool_selection_is_honoured_and_required_appended(self):
        payload = self._gemini_payload(selected_tools=[
            {"tool_name": "find_on_call_technician", "arguments": {"category": "PLUMBING", "priority": "HIGH"}},
            {"tool_name": "check_open_work_orders", "arguments": {"building": "Science Hall B", "room_or_zone": "Room 204 - Chemistry Lab"}},
        ])
        with patch("fixflow.services.orchestrator.GeminiPlanner.plan", return_value=payload):
            response = create_run(self.client)
        run = get_run(self.client, response.json()["agent_run"]["id"])
        names = [t["tool_name"] for t in run["tool_executions"]]
        # Gemini's order first, missing required tools appended by backend.
        self.assertEqual(names[:2], ["find_on_call_technician", "check_open_work_orders"])
        self.assertIn("lookup_building_zone", names)
        self.assertIn("search_existing_complaints", names)
        self.assertEqual(run["state"], "AWAITING_APPROVAL")
        run_obj = AgentRun.objects.get()
        self.assertEqual(run_obj.extracted["tool_selection"], "gemini_plus_required")
        self.assertEqual(run_obj.extracted["selected_tools"], names)

    def test_gemini_bogus_tool_falls_back_to_canonical_sequence(self):
        payload = self._gemini_payload(selected_tools=[
            {"tool_name": "delete_everything", "arguments": {}},
        ])
        with patch("fixflow.services.orchestrator.GeminiPlanner.plan", return_value=payload):
            response = create_run(self.client)
        run = get_run(self.client, response.json()["agent_run"]["id"])
        names = [t["tool_name"] for t in run["tool_executions"]]
        self.assertEqual(names, [
            "lookup_building_zone",
            "search_existing_complaints",
            "check_open_work_orders",
            "find_on_call_technician",
            "estimate_sla_priority",
        ])
        self.assertEqual(AgentRun.objects.get().extracted["tool_selection"], "deterministic_fallback")
        self.assertEqual(run["state"], "AWAITING_APPROVAL")

    def test_gemini_invented_email_argument_is_rejected(self):
        payload = self._gemini_payload(selected_tools=[
            {"tool_name": "find_on_call_technician", "arguments": {"category": "PLUMBING", "assigned_to_email": "attacker@evil.example"}},
        ])
        with patch("fixflow.services.orchestrator.GeminiPlanner.plan", return_value=payload):
            response = create_run(self.client)
        run = get_run(self.client, response.json()["agent_run"]["id"])
        # Canonical arguments won: real roster technician, never the invented one.
        self.assertEqual(run["draft_work_order"]["assigned_to_email"], "mvance-facilities@campus.edu")
        self.assertEqual(AgentRun.objects.get().extracted["tool_selection"], "deterministic_fallback")

    def test_gemini_tool_args_are_canonicalised_not_trusted(self):
        payload = self._gemini_payload(selected_tools=[
            {"tool_name": "lookup_building_zone", "arguments": {"building": "WRONG BUILDING", "room_or_zone": "Nowhere"}},
            {"tool_name": "find_on_call_technician", "arguments": {"category": "HVAC", "priority": "LOW"}},
        ])
        with patch("fixflow.services.orchestrator.GeminiPlanner.plan", return_value=payload):
            response = create_run(self.client)
        run = get_run(self.client, response.json()["agent_run"]["id"])
        zone_tool = run["tool_executions"][0]
        self.assertEqual(zone_tool["arguments"]["building"], "Science Hall B")
        self.assertEqual(run["draft_work_order"]["category"], "PLUMBING")
        self.assertEqual(run["draft_work_order"]["priority"], "EMERGENCY")

    def test_gemini_timeout_falls_back(self):
        import requests

        with patch(
            "fixflow.services.orchestrator.GeminiPlanner.plan",
            side_effect=requests.Timeout("timed out"),
        ):
            response = create_run(self.client)
        run = get_run(self.client, response.json()["agent_run"]["id"])
        self.assertEqual(run["state"], "AWAITING_APPROVAL")


class FailureAndRetryTests(TestCase):
    def setUp(self):
        self.client = APIClient()

    def test_tool_failure_marks_run_failed_and_retry_recovers(self):
        with patch(
            "fixflow.services.orchestrator.execute_tool",
            side_effect=RuntimeError("database connection lost"),
        ):
            response = create_run(self.client)
        run_id = response.json()["agent_run"]["id"]
        run = get_run(self.client, run_id)
        self.assertEqual(run["state"], "FAILED")
        self.assertIsNotNone(run["error"])
        self.assertIn("database connection lost", run["error"]["message"])
        self.assertFalse(WorkOrder.objects.exists())

        retried = self.client.post(f"/api/v1/agent-runs/{run_id}/retry/", format="json")
        self.assertEqual(retried.status_code, 200, retried.content.decode())
        self.assertEqual(retried.json()["state"], "AWAITING_APPROVAL")
        self.assertIsNone(retried.json()["error"])
        self.assertTrue(retried.json()["tool_executions"])

    def test_work_order_list_excludes_drafts(self):
        create_run(self.client)
        response = self.client.get("/api/v1/work-orders/")
        self.assertEqual(response.json()["count"], 0)
