import { describe, expect, it, vi } from 'vitest';
import { AGENT_STATES, getStageStatuses } from '../types/agent';
import { createFixflowService } from '../services/fixflowService';
import { createSimulationStore } from '../services/mockSimulation';

describe('Workflow stage mapping', () => {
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
});

describe('FixFlow service & safety invariants', () => {
  it('enforces explicit boolean send_email on approveRun', async () => {
    const service = createFixflowService({ useSimulation: true, simStore: createSimulationStore() });
    await expect(service.approveRun('run-1', { approved_by: 'Tester' })).rejects.toThrow(
      /Explicit boolean send_email/
    );
  });

  it('simulation mode pauses at AWAITING_APPROVAL and never dispatches email if send_email is false', async () => {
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
    // Advance RECEIVED -> PLANNING -> EXECUTING_TOOLS -> DRAFT_READY -> AWAITING_APPROVAL
    let run = await service.getAgentRun(runId);
    expect(run.state).toBe(AGENT_STATES.PLANNING);
    run = await service.getAgentRun(runId);
    expect(run.state).toBe(AGENT_STATES.EXECUTING_TOOLS);
    run = await service.getAgentRun(runId);
    expect(run.state).toBe(AGENT_STATES.DRAFT_READY);
    run = await service.getAgentRun(runId);
    expect(run.state).toBe(AGENT_STATES.AWAITING_APPROVAL);
    expect(run.email_preview.status).toBe('not_sent');

    // Polling again at AWAITING_APPROVAL must remain paused!
    run = await service.getAgentRun(runId);
    expect(run.state).toBe(AGENT_STATES.AWAITING_APPROVAL);

    // Approve without email
    run = await service.approveRun(runId, { approved_by: 'Duty Manager', send_email: false });
    expect(run.state).toBe(AGENT_STATES.EXECUTING);

    run = await service.getAgentRun(runId);
    expect(run.state).toBe(AGENT_STATES.VERIFYING);
    run = await service.getAgentRun(runId);
    expect(run.state).toBe(AGENT_STATES.COMPLETED);
    expect(run.final_result.email_status).toBe('skipped_by_user');
    expect(run.email_preview.provider_message_id).toBeNull();
  });

  it('live API mode sends Idempotency-Key header on approveRun', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ id: 'run-99', state: AGENT_STATES.EXECUTING }),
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
    vi.unstubAllGlobals();
  });
});
