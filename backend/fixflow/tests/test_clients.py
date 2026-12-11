"""Unit tests for Gemini payload validation and Resend retry behaviour.
HTTP is mocked with unittest.mock - no network calls in tests."""

import json
from unittest.mock import MagicMock, patch

from django.test import SimpleTestCase, override_settings

from fixflow.services.clients import (
    ExternalServiceError,
    ResendClient,
    validate_plan_payload,
)
from fixflow.services.roster import classify_complaint


class ValidatePlanPayloadTests(SimpleTestCase):
    def valid(self):
        return json.dumps({
            "category": "PLUMBING",
            "priority": "HIGH",
            "equipment": "pipe",
            "summary_title": "Fix the leaking pipe",
            "safety_notes": "Isolate valve first.",
            "action_items": ["Isolate valve", "Replace coupling"],
            "plan_steps": [
                {"title": "Inspect", "rationale": "Find leak source."},
                {"title": "Repair", "rationale": "Fix coupling."},
            ],
        })

    def test_valid_payload_accepted_and_extra_id_fields_ignored(self):
        data = json.loads(self.valid())
        data["assigned_to_email"] = "attacker@evil.example"
        data["work_order_id"] = "injected-id"
        result = validate_plan_payload(json.dumps(data))
        self.assertEqual(result["category"], "PLUMBING")
        self.assertNotIn("assigned_to_email", result)
        self.assertNotIn("work_order_id", result)

    def test_invalid_category_rejected(self):
        data = json.loads(self.valid())
        data["category"] = "BOGUS"
        with self.assertRaises(ValueError):
            validate_plan_payload(json.dumps(data))

    def test_non_json_rejected(self):
        with self.assertRaises(ValueError):
            validate_plan_payload("this is not json at all")

    def test_missing_title_rejected(self):
        data = json.loads(self.valid())
        del data["summary_title"]
        with self.assertRaises(ValueError):
            validate_plan_payload(json.dumps(data))


@override_settings(RESEND_API_KEY="test-key", RESEND_MAX_RETRIES=2, RESEND_TIMEOUT_SECONDS=5)
class ResendClientTests(SimpleTestCase):
    def _response(self, status_code=200, payload=None):
        response = MagicMock(status_code=status_code)
        response.json.return_value = payload if payload is not None else {"id": "re_abc123"}
        response.text = "{}"
        return response

    def test_send_returns_provider_id(self):
        with patch("fixflow.services.clients.requests.request", return_value=self._response()) as mock_req:
            provider_id = ResendClient().send(
                to=["tech@campus.edu"], cc=[], subject="WO", body_text="body"
            )
        self.assertEqual(provider_id, "re_abc123")
        self.assertEqual(mock_req.call_args.kwargs["timeout"], 5)

    def test_retry_on_5xx_then_success(self):
        responses = [self._response(500), self._response(200)]
        with patch("fixflow.services.clients.requests.request", side_effect=responses) as mock_req, \
                patch("fixflow.services.clients.time.sleep", return_value=None):
            provider_id = ResendClient().send(to=["a@b.edu"], subject="s", body_text="b")
        self.assertEqual(provider_id, "re_abc123")
        self.assertEqual(mock_req.call_count, 2)

    def test_no_retry_on_4xx(self):
        with patch("fixflow.services.clients.requests.request", return_value=self._response(422)) as mock_req:
            with self.assertRaises(ExternalServiceError):
                ResendClient().send(to=["a@b.edu"], subject="s", body_text="b")
        self.assertEqual(mock_req.call_count, 1)

    def test_missing_provider_id_is_error_not_fake_success(self):
        with patch("fixflow.services.clients.requests.request", return_value=self._response(200, {})):
            with self.assertRaises(ExternalServiceError):
                ResendClient().send(to=["a@b.edu"], subject="s", body_text="b")


class ClassifierTests(SimpleTestCase):
    def _complaint(self, description, category_hint="OTHER", urgency_hint="MEDIUM"):
        return type("C", (), {
            "description": description,
            "building": "Main Block",
            "room_or_zone": "Room 1",
            "category_hint": category_hint,
            "urgency_hint": urgency_hint,
        })()

    def test_water_plus_electric_is_emergency_with_hazard(self):
        category, priority, hazards = classify_complaint(
            self._complaint("Water leaking near electrical socket")
        )
        self.assertEqual(priority, "EMERGENCY")
        self.assertTrue(hazards)

    def test_hint_priority_is_never_downgraded(self):
        _, priority, _ = classify_complaint(
            self._complaint("Light not working", urgency_hint="HIGH")
        )
        self.assertEqual(priority, "HIGH")
