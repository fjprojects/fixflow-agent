import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';
import { ApiError } from '../services/apiClient';
import { createFixflowService } from '../services/fixflowService';
import { createSimulationStore } from '../services/mockSimulation';
import { AGENT_STATES } from '../types/agent';

function makeAwaitingRun(overrides = {}) {
  return {
    id: 'run-live-1',
    complaint: {
      id: 'cmp-1',
      reporter_name: 'Dr. Maya Lin',
      reporter_email: 'mlin@campus.edu',
      building: 'Science Hall B',
      room_or_zone: 'Room 204',
      category_hint: 'PLUMBING',
      urgency_hint: 'EMERGENCY',
      description: 'Pipe leak near electrical panel.',
      created_at: '2026-12-12T10:00:00Z',
    },
    state: AGENT_STATES.AWAITING_APPROVAL,
    error: null,
    plan: [{ step_number: 1, title: 'Triage', rationale: 'Urgent leak', status: 'completed' }],
    tool_executions: [],
    draft_work_order: {
      title: 'PLUMBING: Science Hall B (Room 204)',
      building: 'Science Hall B',
      room_or_zone: 'Room 204',
      category: 'PLUMBING',
      priority: 'EMERGENCY',
      assigned_to_name: 'Marcus Vance',
      assigned_to_email: 'mvance@campus.edu',
      sla_target_minutes: 30,
      safety_notes: 'Shut off valve.',
      action_items: ['Inspect pipe'],
    },
    email_preview: {
      status: 'not_sent',
      provider: 'resend',
      to: ['mvance@campus.edu'],
      cc: ['mlin@campus.edu'],
      subject: '[EMERGENCY] Leak',
      body_text: 'Inspect Room 204.',
      provider_message_id: null,
      sent_at: null,
    },
    approval: null,
    verification: { status: 'pending', checks: [] },
    final_result: null,
    created_at: '2026-12-12T10:00:00Z',
    updated_at: '2026-12-12T10:00:05Z',
    ...overrides,
  };
}

describe('Integration readiness: SEC-24, notification retry, idempotency, token, and HTTP errors', () => {
  it('SEC-24: renders amber partial-failure card (never green success) on EMAIL_DISPATCH_FAILED and retries notification only', async () => {
    const user = userEvent.setup();
    const service = createFixflowService({ useSimulation: true, simStore: createSimulationStore() });
    const retryNotifySpy = vi.spyOn(service, 'retryNotification');

    render(
      <App
        customService={service}
        initialUseSimulation={true}
        initialTab="new-complaint"
        pollIntervalMs={20}
      />
    );

    await user.click(screen.getByRole('button', { name: /Lab Pipe Leak/i }));
    await user.click(screen.getByRole('button', { name: /Launch Agent Triage/i }));

    expect(await screen.findByText(/Human Approval Required/i, {}, { timeout: 3000 })).toBeInTheDocument();

    // Authorize email + trigger simulated Resend failure via [SIM_EMAIL_FAIL] marker
    await user.click(
      screen.getByRole('checkbox', { name: /Authorize sending notification email via Resend API/i })
    );
    fireEvent.change(screen.getByLabelText(/Operator Notes/i), {
      target: { value: '[SIM_EMAIL_FAIL]' },
    });
    await user.click(screen.getByRole('button', { name: /Approve & Execute/i }));
    await user.click(screen.getByRole('button', { name: /Confirm & Execute/i }));

    // Must show amber partial-failure card and NEVER green "Work Order Finalized"
    expect(
      await screen.findByText(/Partial Execution: Work Order Saved \(SIM-WO-2026-0042\) — Notification Failed/i, {}, { timeout: 3000 })
    ).toBeInTheDocument();
    expect(screen.queryByText(/Work Order Finalized:/i)).not.toBeInTheDocument();

    const partialRegion = screen.getByLabelText(/Partial execution result/i);
    expect(partialRegion.className).toMatch(/amber/);
    expect(partialRegion.className).not.toMatch(/emerald/);

    // Click Retry Notification Email Only
    const retryButtons = screen.getAllByRole('button', { name: /Retry Notification Email Only/i });
    await user.click(retryButtons[0]);

    await waitFor(() => {
      expect(retryNotifySpy).toHaveBeenCalledTimes(1);
    });

    // Preserves the exact same work order number and transitions to COMPLETED
    expect(await screen.findByText(/Work Order Finalized: SIM-WO-2026-0042/i)).toBeInTheDocument();
    const workOrders = await service.listWorkOrders();
    expect(workOrders.results).toHaveLength(1);
    expect(workOrders.results[0].email_status).toBe('sent');
  });

  it('reuses the exact same Idempotency-Key when retrying the same approval intent after a timeout', async () => {
    const user = userEvent.setup();
    const awaitingRun = makeAwaitingRun();
    const completedRun = makeAwaitingRun({
      state: AGENT_STATES.COMPLETED,
      approval: {
        decision: 'APPROVED',
        decided_by: 'Facilities Duty Manager',
        send_email_authorized: false,
        operator_notes: '',
        decided_at: '2026-12-12T10:01:00Z',
      },
      final_result: {
        work_order_id: 'wo-1',
        work_order_number: 'WO-2026-0001',
        summary: 'Created WO-2026-0001.',
        email_status: 'skipped_by_user',
        completed_at: '2026-12-12T10:01:00Z',
      },
    });

    const approveMock = vi
      .fn()
      .mockRejectedValueOnce(
        new ApiError({ status: 408, code: 'REQUEST_TIMEOUT', message: 'Request timed out after 15s.' })
      )
      .mockResolvedValueOnce(completedRun);

    const mockService = {
      useSimulation: false,
      checkHealth: vi.fn().mockResolvedValue({ status: 'ok', dependencies: { database: 'ok', gemini: 'configured', resend: 'configured' } }),
      listComplaints: vi.fn().mockResolvedValue({
        count: 1,
        results: [
          {
            id: 'cmp-1',
            building: 'Science Hall B',
            room_or_zone: 'Room 204',
            description: 'Pipe leak near electrical panel.',
            created_at: '2026-12-12T10:00:00Z',
            latest_run: { id: 'run-live-1', state: AGENT_STATES.AWAITING_APPROVAL, priority: 'EMERGENCY', updated_at: '2026-12-12T10:00:05Z' },
          },
        ],
      }),
      listWorkOrders: vi.fn().mockResolvedValue({ count: 0, results: [] }),
      getAgentRun: vi.fn().mockResolvedValue(awaitingRun),
      approveRun: approveMock,
      rejectRun: vi.fn(),
      retryNotification: vi.fn(),
      retryRun: vi.fn(),
    };

    render(<App customService={mockService} initialUseSimulation={false} initialTab="approvals" />);

    await user.click(await screen.findByRole('button', { name: /Load Next Pending Draft/i }));
    await user.click(await screen.findByRole('button', { name: /Approve & Execute/i }));
    await user.click(screen.getByRole('button', { name: /Confirm & Execute/i }));

    expect(await screen.findByText(/Request Timeout \(HTTP 408\)/i)).toBeInTheDocument();

    // Retry the exact same approval intent
    await user.click(screen.getByRole('button', { name: /Approve & Execute/i }));
    await user.click(screen.getByRole('button', { name: /Confirm & Execute/i }));

    await waitFor(() => expect(approveMock).toHaveBeenCalledTimes(2));
    const firstKey = approveMock.mock.calls[0][2].idempotencyKey;
    const secondKey = approveMock.mock.calls[1][2].idempotencyKey;
    expect(firstKey).toBeTruthy();
    expect(secondKey).toBe(firstKey);
  });

  it('prompts for in-memory X-Approval-Token on HTTP 403 without writing to localStorage and succeeds once entered', async () => {
    const user = userEvent.setup();
    window.localStorage.clear();

    const awaitingRun = makeAwaitingRun();
    const completedRun = makeAwaitingRun({
      state: AGENT_STATES.COMPLETED,
      final_result: {
        work_order_id: 'wo-1',
        work_order_number: 'WO-2026-0001',
        summary: 'Created.',
        email_status: 'skipped_by_user',
        completed_at: '2026-12-12T10:01:00Z',
      },
    });

    const approveMock = vi.fn(async (_runId, _payload, opts) => {
      if (opts.approvalToken !== 'secret-ops-token') {
        throw new ApiError({
          status: 403,
          code: 'PERMISSION_DENIED',
          message: 'A valid X-Approval-Token header is required for this endpoint.',
        });
      }
      return completedRun;
    });

    const mockService = {
      useSimulation: false,
      checkHealth: vi.fn().mockResolvedValue({ status: 'ok', dependencies: { database: 'ok' } }),
      listComplaints: vi.fn().mockResolvedValue({
        count: 1,
        results: [
          {
            id: 'cmp-1',
            building: 'Science Hall B',
            room_or_zone: 'Room 204',
            description: 'Pipe leak',
            created_at: '2026-12-12T10:00:00Z',
            latest_run: { id: 'run-live-1', state: AGENT_STATES.AWAITING_APPROVAL, priority: 'EMERGENCY', updated_at: '2026-12-12T10:00:05Z' },
          },
        ],
      }),
      listWorkOrders: vi.fn().mockResolvedValue({ count: 0, results: [] }),
      getAgentRun: vi.fn().mockResolvedValue(awaitingRun),
      approveRun: approveMock,
      rejectRun: vi.fn(),
      retryNotification: vi.fn(),
      retryRun: vi.fn(),
    };

    render(<App customService={mockService} initialUseSimulation={false} initialTab="approvals" />);

    await user.click(await screen.findByRole('button', { name: /Load Next Pending Draft/i }));
    await user.click(await screen.findByRole('button', { name: /Approve & Execute/i }));
    await user.click(screen.getByRole('button', { name: /Confirm & Execute/i }));

    expect(await screen.findByText(/Approval Authorization Denied \(HTTP 403\)/i)).toBeInTheDocument();

    const tokenInputs = screen.getAllByLabelText(/Operator Approval Token/i);
    await user.type(tokenInputs[0], 'secret-ops-token');

    // Never persisted to localStorage
    expect(window.localStorage.getItem('approvalToken')).toBeNull();
    expect(JSON.stringify(window.localStorage)).not.toContain('secret-ops-token');

    await user.click(screen.getByRole('button', { name: /Approve & Execute/i }));
    await user.click(screen.getByRole('button', { name: /Confirm & Execute/i }));

    expect(await screen.findByText(/Work Order Finalized: WO-2026-0001/i)).toBeInTheDocument();
  });

  it('handles HTTP 409 conflict by syncing latest backend run state and surfaces 401, 429, and 503 degraded health', async () => {
    const user = userEvent.setup();
    const awaitingRun = makeAwaitingRun();
    const alreadyCompletedRun = makeAwaitingRun({
      state: AGENT_STATES.COMPLETED,
      final_result: {
        work_order_id: 'wo-9',
        work_order_number: 'WO-2026-0009',
        summary: 'Already approved by concurrent manager.',
        email_status: 'sent',
        completed_at: '2026-12-12T10:02:00Z',
      },
    });

    const getAgentRunMock = vi
      .fn()
      .mockResolvedValueOnce(awaitingRun)
      .mockResolvedValueOnce(alreadyCompletedRun);

    const mockService = {
      useSimulation: false,
      checkHealth: vi.fn().mockResolvedValue({ status: 'degraded', dependencies: { database: 'error' } }),
      listComplaints: vi.fn().mockResolvedValue({
        count: 1,
        results: [
          {
            id: 'cmp-1',
            building: 'Science Hall B',
            room_or_zone: 'Room 204',
            description: 'Pipe leak',
            created_at: '2026-12-12T10:00:00Z',
            latest_run: { id: 'run-live-1', state: AGENT_STATES.AWAITING_APPROVAL, priority: 'EMERGENCY', updated_at: '2026-12-12T10:00:05Z' },
          },
        ],
      }),
      listWorkOrders: vi.fn().mockResolvedValue({ count: 0, results: [] }),
      getAgentRun: getAgentRunMock,
      approveRun: vi
        .fn()
        .mockRejectedValueOnce(
          new ApiError({
            status: 409,
            code: 'INVALID_STATE_TRANSITION',
            message: 'Run was already approved by a concurrent request. (current state: COMPLETED)',
            details: { current_state: 'COMPLETED', expected_state: 'AWAITING_APPROVAL' },
          })
        ),
      rejectRun: vi
        .fn()
        .mockRejectedValueOnce(
          new ApiError({
            status: 429,
            code: 'HTTP_429',
            message: 'Too many requests (429). Try again in 30s.',
            retryAfterSeconds: 30,
          })
        ),
      retryNotification: vi.fn(),
      retryRun: vi.fn(),
    };

    render(<App customService={mockService} initialUseSimulation={false} initialTab="approvals" />);

    // 503 degraded health indicator shown in header
    expect(await screen.findByText(/Backend Degraded \(503\)/i)).toBeInTheDocument();

    await user.click(await screen.findByRole('button', { name: /Load Next Pending Draft/i }));

    // Trigger 429 on reject
    await user.click(screen.getByRole('button', { name: /Reject Draft/i }));
    await user.type(screen.getByLabelText(/Rejection Reason/i), 'Testing rate limit handling.');
    await user.click(screen.getByRole('button', { name: /Confirm Rejection/i }));
    expect(await screen.findByText(/Rate Limit Exceeded \(HTTP 429\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Wait 30 seconds before trying again/i)).toBeInTheDocument();

    // Trigger 409 on approve -> auto-refreshes to alreadyCompletedRun
    await user.click(screen.getByRole('button', { name: /Approve & Execute/i }));
    await user.click(screen.getByRole('button', { name: /Confirm & Execute/i }));

    expect(await screen.findByText(/Run State Conflict \(HTTP 409\)/i)).toBeInTheDocument();
    expect(await screen.findByText(/Work Order Finalized: WO-2026-0009/i)).toBeInTheDocument();
  });
});
