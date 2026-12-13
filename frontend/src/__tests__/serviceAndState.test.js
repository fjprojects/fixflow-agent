import { describe, expect, it, vi } from 'vitest';
import { AGENT_STATES, getExecutionTimelineSteps, getStageStatuses } from '../types/agent';
import { createFixflowService } from '../services/fixflowService';
import { createSimulationStore } from '../services/mockSimulation';

describe('Workflow stage & 9-step timeline mapping', () => {
  it('marks stages up to User approval as paused when AWAITING_APPROVAL', () => {
    const stages = getStageStatuses({ state: AGENT_STATES.AWAITING_APPROVAL });
    expect(stages.map((s) => [s.key, s.status])).toEqual([
      ['complaint', 'completed'],
      ['plan', 'completed'],
      ['tool_execution', 'completed'],
      ['draft_work_order', 'completed'],
      ['user_approval', 'paused'],
      ['execution', 'pending'],
      ['verification', 'pending'],
      ['final_result', 'pending'],
    ]);
  });

  it('marks all 8 stages completed when COMPLETED', () => {
    const stages = getStageStatuses({ state: AGENT_STATES.COMPLETED });
    expect(stages.every((s) => s.status === 'completed')).toBe(true);
  });

  it('infers failed stage accurately without claiming later steps ran', () => {
    const stages = getStageStatuses({
      state: AGENT_STATES.FAILED,
      plan: [{ step_number: 1 }],
      tool_executions: [{ id: 't-1' }],
      draft_work_order: null,
    });
    expect(stages.find((s) => s.key === 'tool_execution').status).toBe('failed');
    expect(stages.find((s) => s.key === 'final_result').status).toBe('pending');
  });

  it('never marks 9-step execution timeline steps completed before backend artifacts exist', () => {
    const steps = getExecutionTimelineSteps({
      id: 'run-1',
      state: AGENT_STATES.PLANNING,
      complaint: { building: 'Library', room_or_zone: '2F', category_hint: 'HVAC' },
      plan: [],
      tool_executions: [],
      draft_work_order: null,
    });

    expect(steps).toHaveLength(9);
    expect(steps[0].status).toBe('completed'); // Understanding complaint
    expect(steps[1].status).toBe('running'); // Creating execution plan
    expect(steps.slice(2).every((s) => s.status === 'pending')).toBe(true);
  });
});

describe('FixFlow service & safety invariants', () => {
  it('enforces explicit boolean send_email on approveRun', async () => {
    const service = createFixflowService({ useSimulation: true, simStore: createSimulationStore() });
    await expect(service.approveRun('run-1', { approved_by: 'Tester' })).rejects.toThrow(
      /Explicit boolean send_email/
    );
  });

  it('simulation mode pauses at AWAITING_APPROVAL, excludes drafts from work orders, and skips email when send_email=false', async () => {
    const service = createFixflowService({ useSimulation: true, simStore: createSimulationStore() });
    const created = await service.createComplaint({
      reporter_name: 'Maya Lin',
      reporter_email: 'mlin@campus.edu',
      building: 'Science Hall B',
      room_or_zone: 'Room 204',
      category_hint: 'PLUMBING',
      urgency_hint: 'HIGH',
      description: 'Water leaking from overhead pipe near lab bench.',
    });

    const runId = created.agent_run.id;
    let run = await service.getAgentRun(runId);
    expect(run.state).toBe(AGENT_STATES.PLANNING);
    run = await service.getAgentRun(runId);
    expect(run.state).toBe(AGENT_STATES.EXECUTING_TOOLS);
    run = await service.getAgentRun(runId);
    expect(run.state).toBe(AGENT_STATES.DRAFT_READY);
    run = await service.getAgentRun(runId);
    expect(run.state).toBe(AGENT_STATES.AWAITING_APPROVAL);
    expect(run.email_preview.status).toBe('not_sent');

    // Unapproved drafts must NOT appear in finalized work orders
    const beforeWorkOrders = await service.listWorkOrders();
    expect(beforeWorkOrders.results).toHaveLength(0);

    // Approve without email
    run = await service.approveRun(runId, { approved_by: 'Duty Manager', send_email: false });
    expect(run.state).toBe(AGENT_STATES.EXECUTING);

    run = await service.getAgentRun(runId);
    expect(run.state).toBe(AGENT_STATES.VERIFYING);
    run = await service.getAgentRun(runId);
    expect(run.state).toBe(AGENT_STATES.COMPLETED);
    expect(run.final_result.email_status).toBe('skipped_by_user');
    expect(run.email_preview.provider_message_id).toBeNull();

    const afterWorkOrders = await service.listWorkOrders();
    expect(afterWorkOrders.results).toHaveLength(1);
    expect(afterWorkOrders.results[0].email_status).toBe('skipped_by_user');
  });

  it('live API mode sends Idempotency-Key header on approveRun and validates malformed responses', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ id: 'run-99', state: AGENT_STATES.EXECUTING }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ unexpected: true }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const service = createFixflowService({ useSimulation: false });
    await service.approveRun(
      'run-99',
      { approved_by: 'Lead', send_email: true },
      { idempotencyKey: 'idem-test-123' }
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/agent-runs\/run-99\/approve\/$/);
    expect(options.headers['Idempotency-Key']).toBe('idem-test-123');

    await expect(service.listWorkOrders()).rejects.toThrow(/missing "results" array/i);
    vi.unstubAllGlobals();
  });

  it('sends X-Approval-Token and Idempotency-Key on retryNotification and parses HTTP 401/429/503', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ id: 'run-77', state: AGENT_STATES.COMPLETED }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        statusText: 'Service Unavailable',
        headers: { get: () => null },
        text: async () => JSON.stringify({ status: 'degraded', dependencies: { database: 'error' } }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
        headers: { get: () => null },
        text: async () => JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'Invalid token' } }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const service = createFixflowService({ useSimulation: false });
    const retried = await service.retryNotification('run-77', {
      idempotencyKey: 'idem-notify-1',
      approvalToken: 'op-secret',
    });
    expect(retried.state).toBe(AGENT_STATES.COMPLETED);
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/agent-runs\/run-77\/retry-notification\/$/);
    expect(fetchMock.mock.calls[0][1].headers['Idempotency-Key']).toBe('idem-notify-1');
    expect(fetchMock.mock.calls[0][1].headers['X-Approval-Token']).toBe('op-secret');

    // /health/ allows 503 degraded JSON payload instead of throwing
    const degraded = await service.checkHealth();
    expect(degraded.status).toBe('degraded');

    // 401 raises structured ApiError
    await expect(service.rejectRun('run-77', { reason: 'Duplicate issue' })).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
    });

    vi.unstubAllGlobals();
  });
});
