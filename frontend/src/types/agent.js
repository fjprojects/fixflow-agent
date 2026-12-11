/**
 * Canonical domain enums and workflow mapping aligned with docs/API_CONTRACT.md
 * and docs/ARCHITECTURE.md.
 */

export const AGENT_STATES = Object.freeze({
  RECEIVED: 'RECEIVED',
  PLANNING: 'PLANNING',
  EXECUTING_TOOLS: 'EXECUTING_TOOLS',
  DRAFT_READY: 'DRAFT_READY',
  AWAITING_APPROVAL: 'AWAITING_APPROVAL',
  EXECUTING: 'EXECUTING',
  VERIFYING: 'VERIFYING',
  COMPLETED: 'COMPLETED',
  REJECTED: 'REJECTED',
  FAILED: 'FAILED',
});

export const ACTIVE_POLLING_STATES = new Set([
  AGENT_STATES.RECEIVED,
  AGENT_STATES.PLANNING,
  AGENT_STATES.EXECUTING_TOOLS,
  AGENT_STATES.DRAFT_READY,
  AGENT_STATES.EXECUTING,
  AGENT_STATES.VERIFYING,
]);

export const TERMINAL_STATES = new Set([
  AGENT_STATES.COMPLETED,
  AGENT_STATES.REJECTED,
  AGENT_STATES.FAILED,
]);

export const PRIORITY_LEVELS = ['LOW', 'MEDIUM', 'HIGH', 'EMERGENCY'];

export const MAINTENANCE_CATEGORIES = [
  { value: 'PLUMBING', label: 'Plumbing' },
  { value: 'ELECTRICAL', label: 'Electrical' },
  { value: 'HVAC', label: 'HVAC / Climate' },
  { value: 'STRUCTURAL', label: 'Structural' },
  { value: 'IT_NETWORK', label: 'IT / Network' },
  { value: 'SAFETY_SECURITY', label: 'Safety & Security' },
  { value: 'CUSTODIAL', label: 'Custodial' },
  { value: 'OTHER', label: 'Other' },
];

export const WORKFLOW_STAGES = [
  { key: 'complaint', label: 'Complaint', states: [AGENT_STATES.RECEIVED] },
  { key: 'plan', label: 'Plan', states: [AGENT_STATES.PLANNING] },
  { key: 'tool_execution', label: 'Tool execution', states: [AGENT_STATES.EXECUTING_TOOLS] },
  { key: 'draft_work_order', label: 'Draft work order', states: [AGENT_STATES.DRAFT_READY] },
  { key: 'user_approval', label: 'User approval', states: [AGENT_STATES.AWAITING_APPROVAL, AGENT_STATES.REJECTED] },
  { key: 'execution', label: 'Execution', states: [AGENT_STATES.EXECUTING] },
  { key: 'verification', label: 'Verification', states: [AGENT_STATES.VERIFYING] },
  { key: 'final_result', label: 'Final result', states: [AGENT_STATES.COMPLETED] },
];

const STATE_STAGE_INDEX = {
  [AGENT_STATES.RECEIVED]: 0,
  [AGENT_STATES.PLANNING]: 1,
  [AGENT_STATES.EXECUTING_TOOLS]: 2,
  [AGENT_STATES.DRAFT_READY]: 3,
  [AGENT_STATES.AWAITING_APPROVAL]: 4,
  [AGENT_STATES.REJECTED]: 4,
  [AGENT_STATES.EXECUTING]: 5,
  [AGENT_STATES.VERIFYING]: 6,
  [AGENT_STATES.COMPLETED]: 7,
};

/**
 * Computes stage status ('completed' | 'active' | 'paused' | 'rejected' | 'failed' | 'pending')
 * for each of the 8 canonical workflow stages given an AgentRun snapshot.
 */
export function getStageStatuses(run) {
  if (!run) {
    return WORKFLOW_STAGES.map((stage, idx) => ({
      ...stage,
      status: idx === 0 ? 'active' : 'pending',
    }));
  }

  const state = run.state;
  const activeIdx =
    state === AGENT_STATES.FAILED
      ? inferFailedStageIndex(run)
      : (STATE_STAGE_INDEX[state] ?? 0);

  return WORKFLOW_STAGES.map((stage, idx) => {
    if (state === AGENT_STATES.COMPLETED) {
      return { ...stage, status: 'completed' };
    }
    if (state === AGENT_STATES.FAILED) {
      if (idx < activeIdx) return { ...stage, status: 'completed' };
      if (idx === activeIdx) return { ...stage, status: 'failed' };
      return { ...stage, status: 'pending' };
    }
    if (state === AGENT_STATES.REJECTED) {
      if (idx < activeIdx) return { ...stage, status: 'completed' };
      if (idx === activeIdx) return { ...stage, status: 'rejected' };
      return { ...stage, status: 'pending' };
    }
    if (state === AGENT_STATES.AWAITING_APPROVAL) {
      if (idx < activeIdx) return { ...stage, status: 'completed' };
      if (idx === activeIdx) return { ...stage, status: 'paused' };
      return { ...stage, status: 'pending' };
    }
    if (idx < activeIdx) return { ...stage, status: 'completed' };
    if (idx === activeIdx) return { ...stage, status: 'active' };
    return { ...stage, status: 'pending' };
  });
}

function inferFailedStageIndex(run) {
  if (run.verification?.checks?.length > 0) return 6;
  if (run.approval?.decision === 'APPROVED') return 5;
  if (run.draft_work_order) return 3;
  if (run.tool_executions?.length > 0) return 2;
  if (run.plan?.length > 0) return 1;
  return 0;
}

export const STATE_BADGE_META = {
  [AGENT_STATES.RECEIVED]: { label: 'Received', tone: 'slate' },
  [AGENT_STATES.PLANNING]: { label: 'Planning', tone: 'blue' },
  [AGENT_STATES.EXECUTING_TOOLS]: { label: 'Executing Tools', tone: 'blue' },
  [AGENT_STATES.DRAFT_READY]: { label: 'Draft Ready', tone: 'indigo' },
  [AGENT_STATES.AWAITING_APPROVAL]: { label: 'Awaiting Approval', tone: 'amber' },
  [AGENT_STATES.EXECUTING]: { label: 'Executing', tone: 'blue' },
  [AGENT_STATES.VERIFYING]: { label: 'Verifying', tone: 'indigo' },
  [AGENT_STATES.COMPLETED]: { label: 'Completed', tone: 'emerald' },
  [AGENT_STATES.REJECTED]: { label: 'Rejected', tone: 'rose' },
  [AGENT_STATES.FAILED]: { label: 'Failed', tone: 'rose' },
};
