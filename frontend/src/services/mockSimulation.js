import { AGENT_STATES } from '../types/agent';
import { ApiError } from './apiClient';

const SLA_BY_PRIORITY = {
  EMERGENCY: 30,
  HIGH: 120,
  MEDIUM: 480,
  LOW: 1440,
};

const TRADE_ROSTER = {
  PLUMBING: { name: 'Marcus Vance', email: 'mvance-facilities@campus.edu' },
  ELECTRICAL: { name: 'Elena Rostova', email: 'erostova-facilities@campus.edu' },
  HVAC: { name: 'Devon Brooks', email: 'dbrooks-facilities@campus.edu' },
  STRUCTURAL: { name: 'Priya Nair', email: 'pnair-facilities@campus.edu' },
  IT_NETWORK: { name: 'Jordan Lee', email: 'jlee-campusit@campus.edu' },
  SAFETY_SECURITY: { name: 'Samira Patel', email: 'spatel-safety@campus.edu' },
  CUSTODIAL: { name: 'Carlos Rivera', email: 'crivera-custodial@campus.edu' },
  OTHER: { name: 'Campus Operations Desk', email: 'opsdesk@campus.edu' },
};

function makeId(prefix) {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
}

function nowIso() {
  return new Date().toISOString();
}

export function createSimulationStore() {
  const runs = new Map();
  const finalizedWorkOrders = [];
  const idempotencyRecords = new Map();
  let woCounter = 41;

  function buildPlan(complaint) {
    return [
      {
        step_number: 1,
        title: 'Classify facility hazard & zone',
        rationale: `Assess ${complaint.category_hint} complaint in ${complaint.building} (${complaint.room_or_zone}).`,
        status: 'pending',
      },
      {
        step_number: 2,
        title: 'Check open duplicate work orders',
        rationale: `Verify whether active tickets already exist for ${complaint.building}.`,
        status: 'pending',
      },
      {
        step_number: 3,
        title: 'Match on-call trade & draft work order',
        rationale: `Determine SLA target and prepare draft work order for human approval.`,
        status: 'pending',
      },
    ];
  }

  function advanceRun(record) {
    const run = record.run;
    const complaint = run.complaint;
    const tech = TRADE_ROSTER[complaint.category_hint] || TRADE_ROSTER.OTHER;
    const priority = complaint.urgency_hint || 'MEDIUM';
    const sla = SLA_BY_PRIORITY[priority] || 480;

    if (run.state === AGENT_STATES.RECEIVED) {
      run.state = AGENT_STATES.PLANNING;
      run.plan = buildPlan(complaint).map((step, i) => ({
        ...step,
        status: i === 0 ? 'running' : 'pending',
      }));
      run.updated_at = nowIso();
      return run;
    }

    if (run.state === AGENT_STATES.PLANNING) {
      run.state = AGENT_STATES.EXECUTING_TOOLS;
      run.plan = run.plan.map((s, i) => ({
        ...s,
        status: i === 0 ? 'completed' : i === 1 ? 'running' : 'pending',
      }));
      run.tool_executions = [
        {
          id: 'sim-t-01',
          tool_name: 'lookup_building_zone',
          arguments: { building: complaint.building, room_or_zone: complaint.room_or_zone },
          status: 'completed',
          duration_ms: 85,
          output: {
            zone_code: `${complaint.building.slice(0, 3).toUpperCase()}-Z1`,
            critical_facility: priority === 'EMERGENCY' || priority === 'HIGH',
          },
          executed_at: nowIso(),
        },
      ];
      run.updated_at = nowIso();
      return run;
    }

    if (run.state === AGENT_STATES.EXECUTING_TOOLS) {
      run.state = AGENT_STATES.DRAFT_READY;
      run.plan = run.plan.map((s) => ({ ...s, status: 'completed' }));

      const matchingOpenWorkOrders = finalizedWorkOrders
        .filter(
          (wo) =>
            wo.building.toLowerCase() === complaint.building.toLowerCase() &&
            wo.room_or_zone.toLowerCase() === complaint.room_or_zone.toLowerCase() &&
            wo.category === complaint.category_hint
        )
        .map((wo) => ({
          work_order_id: wo.id,
          work_order_number: wo.work_order_number,
          complaint_id: runs.get(wo.run_id)?.run?.complaint?.id || wo.run_id,
          status: wo.status || 'OPEN',
          email_status: wo.email_status || 'not_sent',
          category: wo.category,
          title: wo.title,
          priority: wo.priority,
          building: wo.building,
          room_or_zone: wo.room_or_zone,
          created_at: wo.created_at,
        }));

      const matchingActiveRuns = Array.from(runs.values())
        .filter(({ run: other }) => {
          if (other.id === run.id) return false;
          if ([AGENT_STATES.COMPLETED, AGENT_STATES.REJECTED, AGENT_STATES.FAILED].includes(other.state)) {
            return false;
          }
          return (
            other.complaint.building.toLowerCase() === complaint.building.toLowerCase() &&
            other.complaint.room_or_zone.toLowerCase() === complaint.room_or_zone.toLowerCase() &&
            other.complaint.category_hint === complaint.category_hint
          );
        })
        .map(({ run: other }) => ({
          run_id: other.id,
          complaint_id: other.complaint.id,
          category: other.complaint.category_hint,
          state: other.state,
          created_at: other.created_at,
        }));

      const priorComplaintMatches = Array.from(runs.values())
        .filter(
          ({ run: other }) =>
            other.complaint.id !== complaint.id &&
            other.complaint.building.toLowerCase() === complaint.building.toLowerCase() &&
            other.complaint.room_or_zone.toLowerCase() === complaint.room_or_zone.toLowerCase() &&
            other.complaint.category_hint === complaint.category_hint
        )
        .map(({ run: other }) => ({
          complaint_id: other.complaint.id,
          category: other.complaint.category_hint,
          created_at: other.complaint.created_at,
          description_preview: (other.complaint.description || '').slice(0, 160),
        }));

      const uniqueIncidentIds = new Set([
        ...matchingOpenWorkOrders.map((w) => w.complaint_id),
        ...matchingActiveRuns.map((a) => a.complaint_id),
        ...priorComplaintMatches.map((m) => m.complaint_id),
      ]);
      const duplicateMatches = uniqueIncidentIds.size;

      run.tool_executions = [
        ...run.tool_executions,
        {
          id: 'sim-t-02a',
          tool_name: 'search_existing_complaints',
          arguments: {
            building: complaint.building,
            room_or_zone: complaint.room_or_zone,
            exclude_complaint_id: complaint.id,
          },
          status: 'completed',
          duration_ms: 48,
          output: {
            match_count: priorComplaintMatches.length,
            open_matches: priorComplaintMatches.length,
            matches: priorComplaintMatches,
          },
          executed_at: nowIso(),
        },
        {
          id: 'sim-t-02',
          tool_name: 'check_open_work_orders',
          arguments: { building: complaint.building, room_or_zone: complaint.room_or_zone },
          status: 'completed',
          duration_ms: 64,
          output: {
            open_matches: matchingOpenWorkOrders.length + matchingActiveRuns.length,
            work_orders: matchingOpenWorkOrders,
            active_runs: matchingActiveRuns,
          },
          executed_at: nowIso(),
        },
        {
          id: 'sim-t-03',
          tool_name: 'find_on_call_technician',
          arguments: { category: complaint.category_hint, priority },
          status: 'completed',
          duration_ms: 92,
          output: {
            primary_technician: tech.name,
            technician_email: tech.email,
            sla_response_minutes: sla,
          },
          executed_at: nowIso(),
        },
      ];
      run.draft_work_order = {
        title: `${complaint.category_hint}: ${complaint.building} (${complaint.room_or_zone})`,
        building: complaint.building,
        room_or_zone: complaint.room_or_zone,
        category: complaint.category_hint,
        priority,
        assigned_to_name: tech.name,
        assigned_to_email: tech.email,
        sla_target_minutes: sla,
        safety_notes: duplicateMatches
          ? `Verify area safety before repair. ${duplicateMatches} existing complaint/work order match(es) found at this location - confirm before dispatch.`
          : 'Verify area safety and lock out adjacent hazards before repair.',
        duplicate_matches: duplicateMatches,
        duplicate_work_orders: matchingOpenWorkOrders,
        action_items: [
          `Inspect ${complaint.room_or_zone} in ${complaint.building}`,
          'Perform containment and corrective maintenance',
          'Log repair notes and close inspection checklist',
        ],
      };
      run.email_preview = {
        status: 'not_sent',
        provider: 'resend',
        to: [tech.email],
        cc: [complaint.reporter_email],
        subject: `[${priority}] Work Order Draft: ${complaint.building} — ${complaint.room_or_zone}`,
        body_text: `Assigned Technician: ${tech.name}\nLocation: ${complaint.building}, ${complaint.room_or_zone}\nPriority: ${priority} (${sla} min SLA)\nIssue: ${complaint.description}`,
        provider_message_id: null,
        sent_at: null,
      };
      run.updated_at = nowIso();
      return run;
    }

    if (run.state === AGENT_STATES.DRAFT_READY) {
      run.state = AGENT_STATES.AWAITING_APPROVAL;
      run.updated_at = nowIso();
      return run;
    }

    if (run.state === AGENT_STATES.EXECUTING) {
      run.state = AGENT_STATES.VERIFYING;
      run.updated_at = nowIso();
      return run;
    }

    if (run.state === AGENT_STATES.VERIFYING) {
      woCounter += 1;
      const woNum = `SIM-WO-2026-${String(woCounter).padStart(4, '0')}`;
      const woId = makeId('wo');
      const completedAt = nowIso();
      const emailAuthorized = Boolean(run.approval?.send_email_authorized);
      const simulateFail = Boolean(record.simulateEmailFailure);

      if (emailAuthorized && simulateFail) {
        run.email_preview = {
          ...run.email_preview,
          status: 'failed',
          provider_message_id: null,
          sent_at: null,
        };

        const summary = `[DEMO MODE] Work order ${woNum} was created, but Resend notification failed (simulated provider error). Retry notification only.`;
        run.verification = {
          status: 'failed',
          checks: [
            {
              name: 'work_order_persisted',
              passed: true,
              detail: `[DEMO MODE] Recorded draft outcome as ${woNum} in local preview memory.`,
            },
            {
              name: 'sla_timer_started',
              passed: true,
              detail: `[DEMO MODE] ${run.draft_work_order.sla_target_minutes}-minute ${run.draft_work_order.priority} SLA target validated.`,
            },
            {
              name: 'email_dispatch_verified',
              passed: false,
              detail: '[DEMO MODE] Simulated Resend dispatch failure — no provider message id returned.',
            },
          ],
        };
        run.error = {
          code: 'EMAIL_DISPATCH_FAILED',
          message: summary,
          details: {
            work_order_number: woNum,
            work_order_id: woId,
            email_status: 'failed',
            notification_retry_available: true,
          },
        };
        run.final_result = {
          work_order_id: woId,
          work_order_number: woNum,
          summary,
          email_status: 'failed',
          completed_at: completedAt,
        };
        finalizedWorkOrders.unshift({
          id: woId,
          work_order_number: woNum,
          run_id: run.id,
          title: run.draft_work_order.title,
          building: run.draft_work_order.building,
          room_or_zone: run.draft_work_order.room_or_zone,
          category: run.draft_work_order.category,
          priority: run.draft_work_order.priority,
          assigned_to_name: run.draft_work_order.assigned_to_name,
          assigned_to_email: run.draft_work_order.assigned_to_email,
          sla_target_minutes: run.draft_work_order.sla_target_minutes,
          safety_notes: run.draft_work_order.safety_notes,
          action_items: run.draft_work_order.action_items,
          status: 'OPEN',
          email_status: 'failed',
          provider_message_id: null,
          created_at: completedAt,
          is_simulated: true,
        });
        run.state = AGENT_STATES.FAILED;
        run.updated_at = completedAt;
        return run;
      }

      const emailStatus = emailAuthorized ? 'sent' : 'skipped_by_user';

      if (emailAuthorized) {
        run.email_preview = {
          ...run.email_preview,
          status: 'sent',
          provider_message_id: `sim_re_${woCounter}x9a`,
          sent_at: completedAt,
        };
      } else {
        run.email_preview = {
          ...run.email_preview,
          status: 'skipped_by_user',
          provider_message_id: null,
          sent_at: null,
        };
      }

      run.verification = {
        status: 'passed',
        checks: [
          {
            name: 'work_order_persisted',
            passed: true,
            detail: `[DEMO MODE] Recorded draft outcome as ${woNum} in local preview memory (no PostgreSQL write).`,
          },
          {
            name: 'sla_timer_started',
            passed: true,
            detail: `[DEMO MODE] ${run.draft_work_order.sla_target_minutes}-minute ${run.draft_work_order.priority} SLA target validated.`,
          },
          {
            name: 'email_dispatch_verified',
            passed: true,
            detail: emailAuthorized
              ? `[DEMO MODE] Email preview marked as simulated send (${run.email_preview.provider_message_id}) — no real Resend email dispatched.`
              : 'Skipped by operator — no email dispatched.',
          },
        ],
      };

      run.final_result = {
        work_order_id: woId,
        work_order_number: woNum,
        summary: emailAuthorized
          ? `[DEMO MODE] ${woNum} finalized for ${run.draft_work_order.assigned_to_name}; email simulated only.`
          : `[DEMO MODE] ${woNum} finalized for ${run.draft_work_order.assigned_to_name}; email skipped by operator.`,
        email_status: emailStatus,
        completed_at: completedAt,
      };

      finalizedWorkOrders.unshift({
        id: woId,
        work_order_number: woNum,
        run_id: run.id,
        title: run.draft_work_order.title,
        building: run.draft_work_order.building,
        room_or_zone: run.draft_work_order.room_or_zone,
        category: run.draft_work_order.category,
        priority: run.draft_work_order.priority,
        assigned_to_name: run.draft_work_order.assigned_to_name,
        assigned_to_email: run.draft_work_order.assigned_to_email,
        sla_target_minutes: run.draft_work_order.sla_target_minutes,
        safety_notes: run.draft_work_order.safety_notes,
        action_items: run.draft_work_order.action_items,
        status: 'OPEN',
        email_status: emailStatus,
        provider_message_id: run.email_preview.provider_message_id,
        created_at: completedAt,
        is_simulated: true,
      });

      run.state = AGENT_STATES.COMPLETED;
      run.updated_at = completedAt;
      return run;
    }

    return run;
  }

  return {
    async checkHealth() {
      return {
        status: 'ok',
        service: 'fixflow-local-demo',
        timestamp: nowIso(),
        dependencies: {
          database: 'demo_memory',
          gemini: 'simulated',
          resend: 'disabled_in_demo_mode',
        },
      };
    },

    async createComplaint(payload) {
      const complaintId = makeId('cmp');
      const runId = makeId('run');
      const createdAt = nowIso();

      const complaint = {
        id: complaintId,
        reporter_name: payload.reporter_name.trim(),
        reporter_email: payload.reporter_email.trim(),
        building: payload.building.trim(),
        room_or_zone: payload.room_or_zone.trim(),
        category_hint: payload.category_hint || 'OTHER',
        urgency_hint: payload.urgency_hint || 'MEDIUM',
        description: payload.description.trim(),
        created_at: createdAt,
      };

      const run = {
        id: runId,
        is_simulated: true,
        complaint,
        state: AGENT_STATES.RECEIVED,
        error: null,
        plan: [],
        tool_executions: [],
        draft_work_order: null,
        email_preview: null,
        approval: null,
        verification: { status: 'pending', checks: [] },
        final_result: null,
        created_at: createdAt,
        updated_at: createdAt,
      };

      runs.set(runId, { run, simulateEmailFailure: false });

      return {
        complaint,
        agent_run: {
          id: runId,
          complaint_id: complaintId,
          state: run.state,
          current_stage: 'complaint',
          created_at: createdAt,
          updated_at: createdAt,
        },
      };
    },

    async listComplaints(params = {}) {
      let results = Array.from(runs.values())
        .sort((a, b) => new Date(b.run.created_at) - new Date(a.run.created_at))
        .map(({ run }) => ({
          id: run.complaint.id,
          building: run.complaint.building,
          room_or_zone: run.complaint.room_or_zone,
          description: run.complaint.description,
          created_at: run.complaint.created_at,
          latest_run: {
            id: run.id,
            state: run.state,
            priority: run.draft_work_order?.priority || run.complaint.urgency_hint,
            updated_at: run.updated_at,
          },
        }));

      if (params.state) {
        results = results.filter((item) => item.latest_run?.state === params.state);
      }

      return { count: results.length, next: null, previous: null, results };
    },

    async listWorkOrders() {
      return {
        count: finalizedWorkOrders.length,
        results: structuredClone(finalizedWorkOrders),
      };
    },

    async getAgentRun(runId) {
      const record = runs.get(runId);
      if (!record) {
        throw new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Demo run not found.' });
      }
      advanceRun(record);
      return structuredClone(record.run);
    },

    async approveRun(runId, payload, { idempotencyKey } = {}) {
      const record = runs.get(runId);
      if (!record) {
        throw new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Demo run not found.' });
      }
      if (idempotencyKey) {
        const cached = idempotencyRecords.get(`${runId}:approve:${idempotencyKey}`);
        if (cached) return structuredClone(cached);
      }

      const { run } = record;
      if (run.state !== AGENT_STATES.AWAITING_APPROVAL) {
        throw new ApiError({
          status: 409,
          code: 'INVALID_STATE_TRANSITION',
          message: `Run cannot be approved while in state ${run.state}.`,
          details: { current_state: run.state, expected_state: AGENT_STATES.AWAITING_APPROVAL },
        });
      }

      if (Number(run.draft_work_order?.duplicate_matches || 0) > 0 && !String(payload.operator_notes || '').trim()) {
        throw new ApiError({
          status: 409,
          code: 'DUPLICATE_WORK_ORDER',
          message:
            'A duplicate work order already exists for this building, room and category. Approval is rejected; to proceed, resubmit with an explicit explanation in operator_notes.',
          details: {
            duplicate_matches: run.draft_work_order.duplicate_matches,
            matched_work_orders: run.draft_work_order.duplicate_work_orders || [],
            building: run.complaint.building,
            room_or_zone: run.complaint.room_or_zone,
            category: run.draft_work_order.category,
            override_requires: 'non-empty operator_notes explanation',
          },
        });
      }

      if (payload.overrides) {
        run.draft_work_order = {
          ...run.draft_work_order,
          ...payload.overrides,
          sla_target_minutes:
            SLA_BY_PRIORITY[payload.overrides.priority || run.draft_work_order.priority] ||
            run.draft_work_order.sla_target_minutes,
        };
        if (payload.overrides.assigned_to_email) {
          run.email_preview = {
            ...run.email_preview,
            to: [payload.overrides.assigned_to_email],
          };
        }
      }

      record.simulateEmailFailure =
        Boolean(payload._simulateEmailFailure) ||
        String(payload.operator_notes || '').includes('[SIM_EMAIL_FAIL]');

      run.approval = {
        decision: 'APPROVED',
        decided_by: payload.approved_by || 'Campus Duty Operator',
        send_email_authorized: Boolean(payload.send_email),
        operator_notes: payload.operator_notes || '',
        decided_at: nowIso(),
        ...(Number(run.draft_work_order?.duplicate_matches || 0) > 0
          ? {
              duplicate_override: true,
              duplicate_matches: run.draft_work_order.duplicate_matches,
              matched_work_order_numbers: (run.draft_work_order.duplicate_work_orders || []).map(
                (m) => m.work_order_number
              ),
            }
          : {}),
      };
      run.state = AGENT_STATES.EXECUTING;
      run.updated_at = nowIso();

      const snapshot = structuredClone(run);
      if (idempotencyKey) {
        idempotencyRecords.set(`${runId}:approve:${idempotencyKey}`, snapshot);
      }
      return snapshot;
    },

    async rejectRun(runId, payload) {
      const record = runs.get(runId);
      if (!record) {
        throw new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Demo run not found.' });
      }
      const { run } = record;
      if (run.state !== AGENT_STATES.AWAITING_APPROVAL) {
        throw new ApiError({
          status: 409,
          code: 'INVALID_STATE_TRANSITION',
          message: `Run cannot be rejected while in state ${run.state}.`,
        });
      }
      run.approval = {
        decision: 'REJECTED',
        decided_by: payload.rejected_by || 'Campus Duty Operator',
        send_email_authorized: false,
        operator_notes: payload.reason,
        decided_at: nowIso(),
      };
      run.state = AGENT_STATES.REJECTED;
      run.updated_at = nowIso();
      return structuredClone(run);
    },

    async retryNotification(runId, { idempotencyKey } = {}) {
      const record = runs.get(runId);
      if (!record) {
        throw new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Demo run not found.' });
      }
      if (idempotencyKey) {
        const cached = idempotencyRecords.get(`${runId}:retry-notification:${idempotencyKey}`);
        if (cached) return structuredClone(cached);
      }

      const { run } = record;
      const existingWo = finalizedWorkOrders.find((wo) => wo.run_id === runId);
      if (!existingWo || existingWo.email_status !== 'failed') {
        throw new ApiError({
          status: 409,
          code: 'INVALID_STATE_TRANSITION',
          message: 'Notification retry is only available when the previous email dispatch failed.',
          details: { current_state: run.state, expected_state: AGENT_STATES.FAILED },
        });
      }

      const completedAt = nowIso();
      const providerId = `sim_re_${existingWo.work_order_number.slice(-4)}retry`;
      existingWo.email_status = 'sent';
      existingWo.provider_message_id = providerId;

      run.email_preview = {
        ...run.email_preview,
        status: 'sent',
        provider_message_id: providerId,
        sent_at: completedAt,
      };
      run.verification = {
        status: 'passed',
        checks: [
          ...run.verification.checks.filter((c) => c.name !== 'email_dispatch_verified'),
          {
            name: 'email_dispatch_verified',
            passed: true,
            detail: `[DEMO MODE] Retried Resend dispatch (${providerId}) without recreating ${existingWo.work_order_number}.`,
          },
        ],
      };
      run.error = null;
      run.state = AGENT_STATES.COMPLETED;
      run.final_result = {
        work_order_id: existingWo.id,
        work_order_number: existingWo.work_order_number,
        summary: `[DEMO MODE] ${existingWo.work_order_number} notification retried and marked sent; work order preserved.`,
        email_status: 'sent',
        completed_at: completedAt,
      };
      run.updated_at = completedAt;

      const snapshot = structuredClone(run);
      if (idempotencyKey) {
        idempotencyRecords.set(`${runId}:retry-notification:${idempotencyKey}`, snapshot);
      }
      return snapshot;
    },

    async retryRun(runId) {
      const record = runs.get(runId);
      if (!record) {
        throw new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Demo run not found.' });
      }
      if (record.run.state !== AGENT_STATES.FAILED) {
        throw new ApiError({
          status: 409,
          code: 'INVALID_STATE_TRANSITION',
          message: `Run cannot be retried while in state ${record.run.state}.`,
        });
      }
      const existingWo = finalizedWorkOrders.find((wo) => wo.run_id === runId);
      if (existingWo) {
        if (existingWo.email_status === 'failed') {
          return this.retryNotification(runId);
        }
        throw new ApiError({
          status: 409,
          code: 'INVALID_STATE_TRANSITION',
          message: 'This run already has a persisted work order.',
        });
      }
      record.run.state = AGENT_STATES.RECEIVED;
      record.run.error = null;
      record.run.updated_at = nowIso();
      return structuredClone(record.run);
    },
  };
}
