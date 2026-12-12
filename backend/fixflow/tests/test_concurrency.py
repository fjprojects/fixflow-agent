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
import unittest
from unittest.mock import patch

from django.db import connection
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


@override_settings(GEMINI_API_KEY="", RESEND_API_KEY="test-key")
class ConcurrentDuplicateApprovalTests(TransactionTestCase):
    """Two awaiting runs for the same incident approved concurrently:
    the earlier run wins; the later duplicate is rejected 409
    DUPLICATE_WORK_ORDER inside its approval transaction."""

    def test_concurrent_duplicate_approval_rejected(self):
        client = APIClient()
        first_id = create_run(client).json()["agent_run"]["id"]
        second_id = create_run(
            client,
            description="Water leaking again from the same ceiling pipe in Room 204 chemistry lab.",
        ).json()["agent_run"]["id"]

        entered_send = threading.Event()
        release_send = threading.Event()
        winner_result = {}
        send_count = {"n": 0}

        def fake_send(self_client, **kwargs):
            send_count["n"] += 1
            entered_send.set()
            assert release_send.wait(timeout=15)
            return "re_dup_winner"

        def winner():
            thread_client = APIClient()
            response = thread_client.post(
                f"/api/v1/agent-runs/{first_id}/approve/",
                approve_payload(send_email=True, operator_notes=""),
                format="json",
                HTTP_IDEMPOTENCY_KEY="dup-winner-key",
            )
            winner_result["status"] = response.status_code

        with patch("fixflow.services.orchestrator.ResendClient.send", fake_send):
            thread = threading.Thread(target=winner)
            thread.start()
            self.assertTrue(entered_send.wait(timeout=15), "winner never reached dispatch")

            loser = client.post(
                f"/api/v1/agent-runs/{second_id}/approve/",
                approve_payload(send_email=True, operator_notes=""),
                format="json",
                HTTP_IDEMPOTENCY_KEY="dup-loser-key",
            )
            release_send.set()
            thread.join(timeout=15)

        self.assertEqual(winner_result["status"], 200)
        self.assertEqual(loser.status_code, 409, loser.content.decode())
        self.assertEqual(loser.json()["error"]["code"], "DUPLICATE_WORK_ORDER")
        self.assertEqual(
            loser.json()["error"]["details"]["matched_work_orders"][0]["work_order_number"],
            WorkOrder.objects.get().work_order_number,
        )
        self.assertEqual(send_count["n"], 1)
        self.assertEqual(WorkOrder.objects.count(), 1)


@unittest.skipUnless(
    connection.vendor == "postgresql",
    "Simultaneous-start race needs PostgreSQL row locks "
    "(select_for_update); SQLite cannot stage it. "
    "Run with DATABASE_URL pointing at PostgreSQL to enable.",
)
@override_settings(GEMINI_API_KEY="", RESEND_API_KEY="test-key")
class PostgresqlSimultaneousApprovalTests(TransactionTestCase):
    """True barrier-start race, only meaningful on PostgreSQL where
    select_for_update serializes the two approval transactions and the
    loser's in-transaction state re-check sees COMPLETED/EXECUTING."""

    def test_simultaneous_approve_different_keys_creates_one_work_order(self):
        client = APIClient()
        run_id = create_run(client).json()["agent_run"]["id"]

        barrier = threading.Barrier(2)
        results = []
        errors = []
        send_count = {"n": 0}
        send_lock = threading.Lock()

        def fake_send(self_client, **kwargs):
            with send_lock:
                send_count["n"] += 1
            return "re_pg_winner"

        def worker(key):
            thread_client = APIClient()
            try:
                barrier.wait(timeout=10)
                response = thread_client.post(
                    f"/api/v1/agent-runs/{run_id}/approve/",
                    approve_payload(send_email=True),
                    format="json",
                    HTTP_IDEMPOTENCY_KEY=key,
                )
                results.append(response.status_code)
            except Exception as exc:  # pragma: no cover - failure path
                errors.append(exc)

        with patch("fixflow.services.orchestrator.ResendClient.send", fake_send):
            threads = [
                threading.Thread(target=worker, args=(f"pg-key-{i}",)) for i in range(2)
            ]
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join(timeout=30)

        self.assertFalse(errors, f"worker threads raised: {errors}")
        self.assertEqual(sorted(results), [200, 409], results)
        self.assertEqual(WorkOrder.objects.count(), 1)
        self.assertEqual(send_count["n"], 1)
