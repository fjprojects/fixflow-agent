"""Opt-in live integration tests.

These are SKIPPED by default (missing credentials or
FIXFLOW_RUN_LIVE_INTEGRATION_TESTS != "1"). Enable manually with real
credentials in the environment, e.g.:

    set FIXFLOW_RUN_LIVE_INTEGRATION_TESTS=1   (Windows)
    export FIXFLOW_RUN_LIVE_INTEGRATION_TESTS=1 (POSIX)
    python manage.py test fixflow.tests.test_live_integrations

The Gemini test performs a real read-only planning call. The Resend
test NEVER sends email automatically: it requires an explicit
RESEND_TEST_RECIPIENT opt-in and even then only runs when the live flag
above is set by a human - automated test runs must never send emails.
"""

import os
import unittest

from django.conf import settings
from django.test import SimpleTestCase

from fixflow.services.clients import GeminiPlanner, ResendClient

LIVE_ENABLED = os.environ.get("FIXFLOW_RUN_LIVE_INTEGRATION_TESTS", "") == "1"


@unittest.skipUnless(
    LIVE_ENABLED and settings.GEMINI_API_KEY,
    "Live Gemini test disabled: set FIXFLOW_RUN_LIVE_INTEGRATION_TESTS=1 "
    "and GEMINI_API_KEY to enable.",
)
class LiveGeminiTests(SimpleTestCase):
    def test_live_gemini_plan_returns_validated_payload(self):
        complaint = type(
            "C",
            (),
            {
                "reporter_name": "Live Test",
                "building": "Main Block",
                "room_or_zone": "Room 1",
                "category_hint": "OTHER",
                "urgency_hint": "MEDIUM",
                "description": "The projector in Room 1 shows no signal and the fan is noisy.",
            },
        )()
        result = GeminiPlanner().plan(complaint)
        self.assertIn(result["category"], {"ELECTRICAL", "IT_NETWORK", "OTHER", "HVAC"})
        self.assertTrue(result["action_items"])


@unittest.skipUnless(
    LIVE_ENABLED and settings.RESEND_API_KEY and os.environ.get("RESEND_TEST_RECIPIENT"),
    "Live Resend test disabled by design: automated tests must never send "
    "real email. Set FIXFLOW_RUN_LIVE_INTEGRATION_TESTS=1 and "
    "RESEND_TEST_RECIPIENT=<your-test-inbox> to run it manually.",
)
class LiveResendTests(SimpleTestCase):
    def test_live_resend_send_to_explicit_test_recipient(self):
        provider_id = ResendClient().send(
            to=[os.environ["RESEND_TEST_RECIPIENT"]],
            subject="[FixFlow] live integration test",
            body_text="This email was sent by the opt-in live integration test.",
        )
        self.assertTrue(provider_id)
