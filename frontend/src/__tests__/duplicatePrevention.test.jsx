import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';
import { ApiError } from '../services/apiClient';
import { createFixflowService } from '../services/fixflowService';
import { createSimulationStore } from '../services/mockSimulation';
import { AGENT_STATES } from '../types/agent';

function makeDuplicateRun(overrides = {}) {
  return {
    id: 'run-dup-2',
    complaint: {
      id: 'cmp-2',
      reporter_name: 'Dr. Maya Lin',
      reporter_email: 'mlin@campus.edu',
      building: 'Science Hall B',
      room_or_zone: 'Room 204 - Chemistry Lab',
      category_hint: 'PLUMBING',
      urgency_hint: 'EMERGENCY',
      description: 'Water leaking again from overhead pipe in Room 204.',
      created_at: '2026-12-12T12:00:00Z',
    },
    state: AGENT_STATES.AWAITING_APPROVAL,
    error: null,
    plan: [
      { step_number: 1, title: 'Search duplicates', rationale: 'Avoid double dispatch', status: 'completed' },
    ],
    tool_executions: [
      {
        id: 't-dup-1',
        tool_name: 'search_existing_complaints',
        arguments: { building: 'Science Hall B', room_or_zone: 'Room 204 - Chemistry Lab' },
        status: 'completed',
        duration_ms: 42,
        output: {
          match_count: 1,
          open_matches: 1,
          matches: [
            {
              complaint_id: 'cmp-1',
              created_at: '2026-12-12T10:00:00Z',
              description_preview: 'Water leaking steadily from ceiling pipe above fume hood #3.',
            },
          ],
        },
        executed_at: '2026-12-12T12:00:02Z',
      },
      {
        id: 't-dup-2',
        tool_name: 'check_open_work_orders',
        arguments: { building: 'Science Hall B', room_or_zone: 'Room 204 - Chemistry Lab' },
        status: 'completed',
        duration_ms: 55,
        output: {
          open_matches: 1,
          work_orders: [
            {
              work_order_id: 'wo-1',
              work_order_number: 'WO-2026-0001',
              complaint_id: 'cmp-1',
              status: 'OPEN',
              category: 'PLUMBING',
              title: 'PLUMBING issue in Science Hall B (Room 204 - Chemistry Lab)',
              priority: 'EMERGENCY',
              building: 'Science Hall B',
              room_or_zone: 'Room 204 - Chemistry Lab',
              created_at: '2026-12-12T10:05:00Z',
            },
          ],
          active_runs: [],
        },
        executed_at: '2026-12-12T12:00:03Z',
      },
    ],
    draft_work_order: {
      title: 'PLUMBING: Science Hall B (Room 204 - Chemistry Lab)',
      building: 'Science Hall B',
      room_or_zone: 'Room 204 - Chemistry Lab',
      category: 'PLUMBING',
      priority: 'EMERGENCY',
      assigned_to_name: 'Marcus Vance',
      assigned_to_email: 'mvance-facilities@campus.edu',
      sla_target_minutes: 30,
      safety_notes: 'Existing work order match found at this location.',
      duplicate_matches: 1,
      action_items: ['Inspect pipe'],
    },
    email_preview: {
      status: 'not_sent',
      provider: 'resend',
      to: ['mvance-facilities@campus.edu'],
      cc: ['mlin@campus.edu'],
      subject: '[EMERGENCY] Leak',
      body_text: 'Inspect Room 204.',
      provider_message_id: null,
      sent_at: null,
    },
    approval: null,
    verification: { status: 'pending', checks: [] },
    final_result: null,
    created_at: '2026-12-12T12:00:00Z',
    updated_at: '2026-12-12T12:00:05Z',
    ...overrides,
  };
}

function makeServiceForRun(run, approveMock = vi.fn()) {
  return {
    useSimulation: false,
    checkHealth: vi.fn().mockResolvedValue({ status: 'ok', dependencies: { database: 'ok' } }),
    listComplaints: vi.fn().mockResolvedValue({
      count: 1,
      results: [
        {
          id: run.complaint.id,
          building: run.complaint.building,
          room_or_zone: run.complaint.room_or_zone,
          description: run.complaint.description,
          created_at: run.complaint.created_at,
          latest_run: {
            id: run.id,
            state: run.state,
            priority: run.draft_work_order?.priority || 'MEDIUM',
            updated_at: run.updated_at,
          },
        },
      ],
    }),
    listWorkOrders: vi.fn().mockResolvedValue({ count: 0, results: [] }),
    getAgentRun: vi.fn().mockResolvedValue(run),
    approveRun: approveMock,
    rejectRun: vi.fn(),
    retryNotification: vi.fn(),
    retryRun: vi.fn(),
  };
}

describe('Duplicate prevention frontend experience', () => {
  it('1 & 2 & 3: displays prominent duplicate warning with existing work-order details and disables ordinary approval by default', async () => {
    const user = userEvent.setup();
    const dupRun = makeDuplicateRun();
    const service = makeServiceForRun(dupRun);

    render(<App customService={service} initialUseSimulation={false} initialTab="approvals" />);

    await user.click(await screen.findByRole('button', { name: /Load Next Pending Draft/i }));

    // 1. Duplicate warning & why another work order may be unnecessary
    const warning = screen.getByRole('region', { name: /Duplicate work order warning/i });
    expect(warning).toHaveTextContent(/Duplicate Work Order Warning — Approval Blocked by Default/i);
    expect(warning).toHaveTextContent(/risks dispatching duplicate maintenance crews/i);

    // 2. Underlying matching work-order number, location, status, and prior complaint preview
    expect(warning).toHaveTextContent('WO-2026-0001');
    expect(warning).toHaveTextContent('Science Hall B — Room 204 - Chemistry Lab');
    expect(warning).toHaveTextContent(/Status: OPEN/i);
    expect(warning).toHaveTextContent(/Water leaking steadily from ceiling pipe above fume hood #3/i);

    // 3. Ordinary Approve & Execute button is disabled by default
    const approveBtn = screen.getByRole('button', { name: /Approve & Execute/i });
    expect(approveBtn).toBeDisabled();
    expect(screen.getByText(/Blocked: duplicate work order exists/i)).toBeInTheDocument();
  });

  it('4: requires a non-empty override explanation before allowing duplicate approval', async () => {
    const user = userEvent.setup();
    const dupRun = makeDuplicateRun();
    const approveMock = vi.fn();
    const service = makeServiceForRun(dupRun, approveMock);

    render(<App customService={service} initialUseSimulation={false} initialTab="approvals" />);

    await user.click(await screen.findByRole('button', { name: /Load Next Pending Draft/i }));

    // Enable Exceptional Duplicate Override without typing an explanation
    await user.click(
      screen.getByRole('checkbox', { name: /Override duplicate block \(exceptional approval\)/i })
    );

    const overrideBtn = screen.getByRole('button', { name: /Override & Approve/i });
    expect(overrideBtn).toBeEnabled();
    await user.click(overrideBtn);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /A non-empty override explanation is required/i
    );
    expect(approveMock).not.toHaveBeenCalled();
  });

  it('5: confirms and submits valid duplicate override using exact backend operator_notes field', async () => {
    const user = userEvent.setup();
    const dupRun = makeDuplicateRun();
    const completedRun = makeDuplicateRun({
      state: AGENT_STATES.COMPLETED,
      approval: {
        decision: 'APPROVED',
        decided_by: 'Facilities Duty Manager',
        send_email_authorized: false,
        operator_notes: 'First repair completed; secondary pipe joint ruptured.',
        decided_at: '2026-12-12T12:05:00Z',
      },
      final_result: {
        work_order_id: 'wo-2',
        work_order_number: 'WO-2026-0002',
        summary: 'Created WO-2026-0002.',
        email_status: 'skipped_by_user',
        completed_at: '2026-12-12T12:05:00Z',
      },
    });
    const approveMock = vi.fn().mockResolvedValue(completedRun);
    const service = makeServiceForRun(dupRun, approveMock);

    render(<App customService={service} initialUseSimulation={false} initialTab="approvals" />);

    await user.click(await screen.findByRole('button', { name: /Load Next Pending Draft/i }));

    await user.click(
      screen.getByRole('checkbox', { name: /Override duplicate block \(exceptional approval\)/i })
    );
    await user.type(
      screen.getByLabelText(/Duplicate Override Explanation/i),
      'First repair completed; secondary pipe joint ruptured.'
    );

    await user.click(screen.getByRole('button', { name: /Override & Approve/i }));
    const confirmDialog = screen.getByRole('alertdialog', {
      name: /Confirm duplicate override approval/i,
    });
    expect(confirmDialog).toHaveTextContent(/First repair completed; secondary pipe joint ruptured\./i);

    await user.click(screen.getByRole('button', { name: /Confirm & Execute/i }));

    await waitFor(() => {
      expect(approveMock).toHaveBeenCalledWith(
        'run-dup-2',
        expect.objectContaining({
          approved_by: 'Facilities Duty Manager',
          send_email: false,
          operator_notes: 'First repair completed; secondary pipe joint ruptured.',
        }),
        expect.objectContaining({ idempotencyKey: expect.any(String) })
      );
    });

    // Ensure no invented fields were sent
    const sentPayload = approveMock.mock.calls[0][1];
    expect(Object.keys(sentPayload).sort()).toEqual([
      'approved_by',
      'operator_notes',
      'overrides',
      'send_email',
    ]);

    expect(await screen.findByText(/Work Order Finalized: WO-2026-0002/i)).toBeInTheDocument();
  });

  it('6: handles backend rejection of override (409 DUPLICATE_WORK_ORDER & 400 validation) without showing success', async () => {
    const user = userEvent.setup();
    const dupRun = makeDuplicateRun();
    const approveMock = vi
      .fn()
      .mockRejectedValueOnce(
        new ApiError({
          status: 409,
          code: 'DUPLICATE_WORK_ORDER',
          message: 'Duplicate work order WO-2026-0001 already exists for Science Hall B.',
          details: { current_state: 'AWAITING_APPROVAL', expected_state: 'AWAITING_APPROVAL' },
        })
      )
      .mockRejectedValueOnce(
        new ApiError({
          status: 400,
          code: 'VALIDATION_ERROR',
          message: 'Explicit operator justification is required for this approval.',
          details: { operator_notes: ['Override reason insufficient.'] },
        })
      );
    const service = makeServiceForRun(dupRun, approveMock);

    render(<App customService={service} initialUseSimulation={false} initialTab="approvals" />);

    await user.click(await screen.findByRole('button', { name: /Load Next Pending Draft/i }));

    await user.click(
      screen.getByRole('checkbox', { name: /Override duplicate block \(exceptional approval\)/i })
    );
    await user.type(screen.getByLabelText(/Duplicate Override Explanation/i), 'Attempting override.');

    // First attempt -> 409 DUPLICATE_WORK_ORDER
    await user.click(screen.getByRole('button', { name: /Override & Approve/i }));
    await user.click(screen.getByRole('button', { name: /Confirm & Execute/i }));

    expect(await screen.findByText(/Duplicate Work Order Blocked \(HTTP 409\)/i)).toBeInTheDocument();
    expect(screen.queryByText(/Work Order Finalized:/i)).not.toBeInTheDocument();

    // Second attempt -> 400 VALIDATION_ERROR
    await user.click(screen.getByRole('button', { name: /Override & Approve/i }));
    await user.click(screen.getByRole('button', { name: /Confirm & Execute/i }));

    expect(await screen.findByText(/Validation Error \(HTTP 400\)/i)).toBeInTheDocument();
    expect(screen.queryByText(/Work Order Finalized:/i)).not.toBeInTheDocument();
  });

  it('7: keeps normal approval enabled when there are no duplicate matches', async () => {
    const user = userEvent.setup();
    const service = createFixflowService({ useSimulation: true, simStore: createSimulationStore() });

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
    expect(screen.queryByRole('region', { name: /Duplicate work order warning/i })).not.toBeInTheDocument();

    const approveBtn = screen.getByRole('button', { name: /Approve & Execute/i });
    expect(approveBtn).toBeEnabled();
  });

  it('8: ignores unrelated-category work orders in the same room and surfaces late 409 DUPLICATE_WORK_ORDER matched_work_orders', async () => {
    const user = userEvent.setup();
    const differentCategoryRun = makeDuplicateRun({
      tool_executions: [
        {
          id: 't-diff-1',
          tool_name: 'check_open_work_orders',
          arguments: { building: 'Science Hall B', room_or_zone: 'Room 204 - Chemistry Lab' },
          status: 'completed',
          duration_ms: 40,
          output: {
            open_matches: 1,
            work_orders: [
              {
                work_order_id: 'wo-elec-1',
                work_order_number: 'WO-2026-0010',
                complaint_id: 'cmp-elec-1',
                status: 'OPEN',
                category: 'ELECTRICAL',
                title: 'Light fixture replacement',
                priority: 'LOW',
                created_at: '2026-12-12T09:00:00Z',
              },
            ],
            active_runs: [],
          },
        },
      ],
      draft_work_order: {
        title: 'PLUMBING: Science Hall B (Room 204 - Chemistry Lab)',
        building: 'Science Hall B',
        room_or_zone: 'Room 204 - Chemistry Lab',
        category: 'PLUMBING',
        priority: 'EMERGENCY',
        assigned_to_name: 'Marcus Vance',
        assigned_to_email: 'mvance-facilities@campus.edu',
        sla_target_minutes: 30,
        safety_notes: 'Check pipe.',
        duplicate_matches: 0,
        duplicate_work_orders: [],
        action_items: ['Inspect pipe'],
      },
    });

    const approveMock = vi.fn().mockRejectedValueOnce(
      new ApiError({
        status: 409,
        code: 'DUPLICATE_WORK_ORDER',
        message: 'A duplicate work order already exists for this building, room and category.',
        details: {
          duplicate_matches: 1,
          matched_work_orders: [
            {
              work_order_id: 'wo-late-1',
              work_order_number: 'WO-2026-0099',
              status: 'OPEN',
              category: 'PLUMBING',
              priority: 'EMERGENCY',
              building: 'Science Hall B',
              room_or_zone: 'Room 204 - Chemistry Lab',
              created_at: '2026-12-12T12:04:00Z',
            },
          ],
        },
      })
    );
    const service = makeServiceForRun(differentCategoryRun, approveMock);

    render(<App customService={service} initialUseSimulation={false} initialTab="approvals" />);

    await user.click(await screen.findByRole('button', { name: /Load Next Pending Draft/i }));

    // Unrelated ELECTRICAL work order must NOT block PLUMBING approval
    expect(screen.queryByRole('region', { name: /Duplicate work order warning/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Approve & Execute/i }));
    await user.click(screen.getByRole('button', { name: /Confirm & Execute/i }));

    // Concurrent 409 DUPLICATE_WORK_ORDER surfaces matched WO-2026-0099 and blocks default approval
    expect(await screen.findByText(/Duplicate Work Order Blocked \(HTTP 409\)/i)).toBeInTheDocument();
    const warning = screen.getByRole('region', { name: /Duplicate work order warning/i });
    expect(warning).toHaveTextContent('WO-2026-0099');
    expect(screen.getByRole('button', { name: /Approve & Execute/i })).toBeDisabled();
  });
});
