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
  { value: 'PLUMBING', label: 'Plumbing', mlLabel: 'പ്ലംബിംഗ് (Plumbing)', department: 'Plumbing & Water Systems' },
  { value: 'ELECTRICAL', label: 'Electrical', mlLabel: 'ഇലക്ട്രിക്കൽ (Electrical)', department: 'Electrical Engineering' },
  { value: 'HVAC', label: 'HVAC / Climate', mlLabel: 'എച്ച്‌വി‌എസി / എസി (HVAC)', department: 'HVAC & Mechanical' },
  { value: 'STRUCTURAL', label: 'Structural', mlLabel: 'നിർമ്മാണ / സ്ട്രക്ചറൽ (Structural)', department: 'Civil & Structural' },
  { value: 'IT_NETWORK', label: 'IT / Network', mlLabel: 'ഐടി / നെറ്റ്‌വർക്ക് (IT)', department: 'Campus IT & Networking' },
  { value: 'SAFETY_SECURITY', label: 'Safety & Security', mlLabel: 'സുരക്ഷ (Safety)', department: 'Campus Safety & Security' },
  { value: 'CUSTODIAL', label: 'Custodial', mlLabel: 'ശുചീകരണം (Custodial)', department: 'Custodial Services' },
  { value: 'OTHER', label: 'Other', mlLabel: 'മറ്റുള്ളവ (Other)', department: 'Campus Operations Desk' },
];

export function getDepartmentLabel(category) {
  return (
    MAINTENANCE_CATEGORIES.find((c) => c.value === category)?.department ||
    category ||
    'Unassigned Department'
  );
}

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

/**
 * 9-step visible execution timeline derived strictly from recorded backend evidence.
 * Never marks a step completed before the corresponding backend state/artifact exists.
 */
export function getExecutionTimelineSteps(run) {
  if (!run) return [];

  const state = run.state;
  const tools = Array.isArray(run.tool_executions) ? run.tool_executions : [];
  const plan = Array.isArray(run.plan) ? run.plan : [];

  const dupContext = extractDuplicateContext(run);
  const duplicateTools = tools.filter(
    (t) =>
      t.tool_name?.includes('open_work_orders') ||
      t.tool_name?.includes('duplicate') ||
      t.tool_name?.includes('existing')
  );
  const hasDuplicateTool = duplicateTools.length > 0;
  const anyDuplicateToolFailed = duplicateTools.some((t) => t.status === 'failed');

  const hasDeptTool = tools.some(
    (t) =>
      t.tool_name?.includes('technician') ||
      t.tool_name?.includes('department') ||
      t.tool_name?.includes('building_zone')
  );
  const deptTool = tools.find(
    (t) => t.tool_name?.includes('technician') || t.tool_name?.includes('department')
  );

  const woNumbers = dupContext.workOrders.map((w) => w.work_order_number).filter(Boolean);
  const dupTimelineDetail = hasDuplicateTool
    ? dupContext.hasDuplicates
      ? `Matches found: ${dupContext.duplicateCount}${woNumbers.length > 0 ? ` (${woNumbers.join(', ')})` : ''}`
      : 'Open matches found: 0'
    : 'Checking open work orders & duplicates';

  const steps = [
    {
      step: 1,
      key: 'understanding',
      title: 'Understanding complaint',
      status: run.complaint ? 'completed' : state === AGENT_STATES.RECEIVED ? 'running' : 'pending',
      detail: run.complaint
        ? `${run.complaint.building} · ${run.complaint.room_or_zone} (${run.complaint.category_hint})`
        : 'Waiting for intake record',
    },
    {
      step: 2,
      key: 'planning',
      title: 'Creating execution plan',
      status:
        plan.length > 0 && state !== AGENT_STATES.PLANNING
          ? 'completed'
          : state === AGENT_STATES.PLANNING
            ? 'running'
            : state === AGENT_STATES.FAILED && plan.length === 0
              ? 'failed'
              : 'pending',
      detail:
        plan.length > 0
          ? `${plan.length} triage steps generated`
          : 'Waiting for Gemini execution plan',
    },
    {
      step: 3,
      key: 'search_existing',
      title: 'Searching existing complaints',
      status: hasDuplicateTool
        ? anyDuplicateToolFailed
          ? 'failed'
          : 'completed'
        : state === AGENT_STATES.EXECUTING_TOOLS
          ? 'running'
          : 'pending',
      detail: dupTimelineDetail,
    },
    {
      step: 4,
      key: 'check_department',
      title: 'Checking responsible department',
      status: hasDeptTool
        ? deptTool?.status === 'failed'
          ? 'failed'
          : 'completed'
        : state === AGENT_STATES.EXECUTING_TOOLS
          ? 'running'
          : 'pending',
      detail: deptTool?.output?.primary_technician
        ? `${getDepartmentLabel(run.complaint?.category_hint)} → ${deptTool.output.primary_technician}`
        : `Department lookup (${getDepartmentLabel(run.complaint?.category_hint)})`,
    },
    {
      step: 5,
      key: 'prepare_work_order',
      title: 'Preparing work order',
      status: run.draft_work_order
        ? 'completed'
        : state === AGENT_STATES.DRAFT_READY
          ? 'running'
          : 'pending',
      detail: run.draft_work_order
        ? `${run.draft_work_order.priority} · ${run.draft_work_order.sla_target_minutes} min SLA`
        : 'Synthesizing structured work order draft',
    },
    {
      step: 6,
      key: 'request_approval',
      title: 'Requesting approval',
      status:
        state === AGENT_STATES.AWAITING_APPROVAL
          ? 'paused'
          : state === AGENT_STATES.REJECTED
            ? 'rejected'
            : run.approval?.decision === 'APPROVED'
              ? 'completed'
              : 'pending',
      detail:
        state === AGENT_STATES.AWAITING_APPROVAL
          ? 'Paused for explicit human authorization'
          : state === AGENT_STATES.REJECTED
            ? `Rejected: ${run.approval?.operator_notes || 'No reason provided'}`
            : run.approval?.decision === 'APPROVED'
              ? `Approved by ${run.approval.decided_by}`
              : 'Awaiting draft readiness',
    },
    {
      step: 7,
      key: 'execute_approved',
      title: 'Executing approved actions',
      status:
        state === AGENT_STATES.EXECUTING
          ? 'running'
          : [AGENT_STATES.VERIFYING, AGENT_STATES.COMPLETED].includes(state)
            ? 'completed'
            : state === AGENT_STATES.FAILED && run.approval?.decision === 'APPROVED'
              ? 'failed'
              : 'pending',
      detail:
        run.final_result?.email_status === 'failed'
          ? `Work order ${run.final_result.work_order_number} saved; Resend notification failed`
          : run.approval?.decision === 'APPROVED'
            ? run.approval.send_email_authorized
              ? 'Persisting work order & dispatching Resend notification'
              : 'Persisting work order (email skipped by operator)'
            : 'Blocked until human approval',
    },
    {
      step: 8,
      key: 'verify_results',
      title: 'Verifying results',
      status:
        state === AGENT_STATES.VERIFYING
          ? 'running'
          : run.verification?.status === 'passed'
            ? 'completed'
            : run.verification?.status === 'failed'
              ? 'failed'
              : 'pending',
      detail:
        run.verification?.checks?.length > 0
          ? `${run.verification.checks.filter((c) => c.passed).length}/${run.verification.checks.length} checks passed`
          : 'Awaiting execution verification',
    },
    {
      step: 9,
      key: 'deliver_report',
      title: 'Delivering final report',
      status:
        state === AGENT_STATES.COMPLETED && run.final_result
          ? 'completed'
          : state === AGENT_STATES.FAILED && run.verification?.checks?.length > 0
            ? 'failed'
            : 'pending',
      detail: run.final_result
        ? `${run.final_result.work_order_number} · Email: ${run.final_result.email_status}`
        : 'Pending verified completion',
    },
  ];

  // If run failed during an active stage and that step wasn't marked failed yet, mark the first non-completed step failed.
  if (state === AGENT_STATES.FAILED && !steps.some((s) => s.status === 'failed')) {
    const idx = steps.findIndex((s) => s.status === 'running' || s.status === 'pending');
    if (idx >= 0) {
      steps[idx] = { ...steps[idx], status: 'failed', detail: run.error?.message || steps[idx].detail };
    }
  }

  return steps;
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

/**
 * Extracts verified duplicate match details from AgentRun draft, tool_executions,
 * and optional 409 DUPLICATE_WORK_ORDER error details strictly matching origin/backend-agent (e665f95).
 */
export function extractDuplicateContext(run, apiErrorInfo = null) {
  if (!run) {
    return {
      hasDuplicates: false,
      duplicateCount: 0,
      location: '',
      workOrders: [],
      activeRuns: [],
      priorComplaints: [],
    };
  }

  const draft = run.draft_work_order || {};
  const effectiveCategory = draft.category || run.complaint?.category_hint || null;
  const matchesCategory = (entryCategory) =>
    !effectiveCategory || !entryCategory || entryCategory === effectiveCategory;

  const tools = Array.isArray(run.tool_executions) ? run.tool_executions : [];
  const openOrdersTool = tools.find((t) => t.tool_name === 'check_open_work_orders');
  const existingTool = tools.find((t) => t.tool_name === 'search_existing_complaints');

  const draftWorkOrders = Array.isArray(draft.duplicate_work_orders)
    ? draft.duplicate_work_orders
    : [];
  const toolWorkOrders = (Array.isArray(openOrdersTool?.output?.work_orders)
    ? openOrdersTool.output.work_orders
    : []
  ).filter((wo) => matchesCategory(wo.category));

  const errWorkOrders =
    apiErrorInfo?.code === 'DUPLICATE_WORK_ORDER' &&
    Array.isArray(apiErrorInfo?.details?.matched_work_orders)
      ? apiErrorInfo.details.matched_work_orders
      : [];

  // Merge and deduplicate work orders, preferring richer records from tool/error payloads
  const woMap = new Map();
  for (const wo of [...toolWorkOrders, ...draftWorkOrders, ...errWorkOrders]) {
    const key = wo.work_order_id || wo.work_order_number;
    if (!key) continue;
    woMap.set(key, { ...(woMap.get(key) || {}), ...wo });
  }
  const workOrders = Array.from(woMap.values());

  const activeRuns = (Array.isArray(openOrdersTool?.output?.active_runs)
    ? openOrdersTool.output.active_runs
    : []
  ).filter((ar) => matchesCategory(ar.category));

  const priorComplaints = (Array.isArray(existingTool?.output?.matches)
    ? existingTool.output.matches
    : []
  ).filter((mc) => matchesCategory(mc.category));

  const incidentIds = new Set();
  for (const wo of workOrders) {
    if (wo.complaint_id) incidentIds.add(wo.complaint_id);
  }
  for (const ar of activeRuns) {
    if (ar.complaint_id) incidentIds.add(ar.complaint_id);
  }
  for (const mc of priorComplaints) {
    if (mc.complaint_id) incidentIds.add(mc.complaint_id);
  }

  const draftDupCount = Number(draft.duplicate_matches || 0);
  const errDupCount =
    apiErrorInfo?.code === 'DUPLICATE_WORK_ORDER'
      ? Number(apiErrorInfo?.details?.duplicate_matches || 0)
      : 0;
  const derivedCount =
    incidentIds.size || Math.max(workOrders.length + activeRuns.length, priorComplaints.length);
  const duplicateCount = Math.max(draftDupCount, errDupCount, derivedCount);

  const building = draft.building || run.complaint?.building || '';
  const room = draft.room_or_zone || run.complaint?.room_or_zone || '';
  const location = building && room ? `${building} — ${room}` : building || room;

  return {
    hasDuplicates:
      duplicateCount > 0 ||
      workOrders.length > 0 ||
      activeRuns.length > 0 ||
      priorComplaints.length > 0,
    duplicateCount,
    location,
    workOrders,
    activeRuns,
    priorComplaints,
  };
}
