"""Concurrent approval safety.

An approval request that overlaps another in-flight approval for the
same run (different idempotency key) must not create a second work
order or send a second email: the loser gets a 409 conflict.

Overlap is staged deterministically at the email-dispatch window: the
winner has committed its transaction (state EXECUTING, work order
persisted) and is inside the Resend call when the second request
arrives. The in-transaction row-lock re-check (PostgreSQL
select_for_update) covers the earlier window; SQLite has no row locks,
so it cannot stage that sub-window with real threads.
Resend is mocked - no real email is ever sent.
"""

import threading
from unittest.mock import patch

from django.test import TransactionTestCase, override_settings
from rest_framework.test import APIClient

from fixflow.models import WorkOrder

from .test_api import approve_payload, create_run


@override_settings(GEMINI_API_KEY="", RESEND_API_KEY="test-key")
class ConcurrentApprovalTests(TransactionTestCase):
    def test_overlapping_approve_different_key_conflicts_single_work_order(self):
        client = APIClient()
        run_id = create_run(client).json()["agent_run"]["id"]

        entered_send = threading.Event()
        release_send = threading.Event()
        winner_result = {}
        send_count = {"n": 0}

        def fake_send(self_client, **kwargs):
            send_count["n"] += 1
            entered_send.set()
            # Hold the dispatch window open while the loser arrives.
            assert release_send.wait(timeout=15)
            return "re_concurrent_winner"

        def winner():
            thread_client = APIClient()
            response = thread_client.post(
                f"/api/v1/agent-runs/{run_id}/approve/",
                approve_payload(send_email=True),
                format="json",
                HTTP_IDEMPOTENCY_KEY="winner-key",
            )
            winner_result["status"] = response.status_code

        with patch("fixflow.services.orchestrator.ResendClient.send", fake_send):
            thread = threading.Thread(target=winner)
            thread.start()
            self.assertTrue(entered_send.wait(timeout=15), "winner never reached dispatch")

            # Concurrent second approval (different idempotency key)
            # while the winner is mid-execution.
            loser = client.post(
                f"/api/v1/agent-runs/{run_id}/approve/",
                approve_payload(send_email=True),
                format="json",
                HTTP_IDEMPOTENCY_KEY="loser-key",
            )
            release_send.set()
            thread.join(timeout=15)

        self.assertEqual(loser.status_code, 409, loser.content.decode())
        self.assertEqual(loser.json()["error"]["code"], "INVALID_STATE_TRANSITION")
        self.assertEqual(winner_result["status"], 200)
        self.assertEqual(send_count["n"], 1)
        self.assertEqual(WorkOrder.objects.count(), 1)
        work_order = WorkOrder.objects.get()
        self.assertEqual(work_order.email_status, "sent")
        self.assertEqual(work_order.provider_message_id, "re_concurrent_winner")
