import { ApiError, apiRequest, generateIdempotencyKey } from './apiClient';
import { createSimulationStore } from './mockSimulation';

const defaultSimStore = createSimulationStore();

export function isDefaultMockMode() {
  return String(import.meta.env.VITE_USE_MOCK_API || '').toLowerCase() === 'true';
}

function assertObject(value, context) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ApiError({
      status: 502,
      code: 'INVALID_RESPONSE',
      message: `Invalid ${context} response format from backend.`,
    });
  }
  return value;
}

function validateComplaintPayload(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new ApiError({ status: 400, code: 'VALIDATION_ERROR', message: 'Complaint payload is required.' });
  }
  const required = ['reporter_name', 'reporter_email', 'building', 'room_or_zone', 'description'];
  for (const field of required) {
    if (!String(payload[field] || '').trim()) {
      throw new ApiError({
        status: 400,
        code: 'VALIDATION_ERROR',
        message: `Field "${field}" is required.`,
      });
    }
  }
}

function validateAgentRunResponse(run) {
  assertObject(run, 'agent run');
  if (!run.id || !run.state) {
    throw new ApiError({
      status: 502,
      code: 'INVALID_RESPONSE',
      message: 'Backend agent run payload is missing required "id" or "state" fields.',
    });
  }
  return run;
}

function validateListResponse(data, context) {
  assertObject(data, context);
  if (!Array.isArray(data.results)) {
    throw new ApiError({
      status: 502,
      code: 'INVALID_RESPONSE',
      message: `Backend ${context} payload is missing "results" array.`,
    });
  }
  return data;
}

/**
 * Unified service facade supporting both the live Django REST Framework API
 * and an explicit DEMO MODE local simulation store for offline UI review.
 */
export function createFixflowService({ useSimulation = isDefaultMockMode(), simStore = defaultSimStore } = {}) {
  return {
    useSimulation,

    async checkHealth(signal) {
      if (useSimulation) return simStore.checkHealth();
      const res = await apiRequest('/health/', { signal, timeoutMs: 6000 });
      return assertObject(res, 'health');
    },

    async createComplaint(payload, signal) {
      validateComplaintPayload(payload);
      if (useSimulation) return simStore.createComplaint(payload);
      const res = await apiRequest('/complaints/', { method: 'POST', body: payload, signal });
      assertObject(res, 'create complaint');
      if (!res.agent_run?.id) {
        throw new ApiError({
          status: 502,
          code: 'INVALID_RESPONSE',
          message: 'Backend complaint response missing "agent_run.id".',
        });
      }
      return res;
    },

    async listComplaints(params = {}, signal) {
      if (useSimulation) return simStore.listComplaints(params);
      const search = new URLSearchParams();
      if (params.limit) search.set('limit', String(params.limit));
      if (params.offset) search.set('offset', String(params.offset));
      if (params.state) search.set('state', params.state);
      const qs = search.toString();
      const res = await apiRequest(`/complaints/${qs ? `?${qs}` : ''}`, { signal, retries: 1 });
      return validateListResponse(res, 'complaints list');
    },

    async listWorkOrders(params = {}, signal) {
      if (useSimulation) return simStore.listWorkOrders(params);
      const search = new URLSearchParams();
      if (params.limit) search.set('limit', String(params.limit));
      if (params.offset) search.set('offset', String(params.offset));
      const qs = search.toString();
      const res = await apiRequest(`/work-orders/${qs ? `?${qs}` : ''}`, { signal, retries: 1 });
      return validateListResponse(res, 'work orders list');
    },

    async getAgentRun(runId, signal) {
      if (!runId) {
        throw new ApiError({ status: 400, code: 'VALIDATION_ERROR', message: 'Run ID is required.' });
      }
      if (useSimulation) return simStore.getAgentRun(runId);
      const res = await apiRequest(`/agent-runs/${encodeURIComponent(runId)}/`, { signal, retries: 1 });
      return validateAgentRunResponse(res);
    },

    async approveRun(runId, payload, { idempotencyKey = generateIdempotencyKey(), signal } = {}) {
      if (typeof payload?.send_email !== 'boolean') {
        throw new Error('Explicit boolean send_email choice is required before approval.');
      }
      if (useSimulation) return simStore.approveRun(runId, payload);
      const res = await apiRequest(`/agent-runs/${encodeURIComponent(runId)}/approve/`, {
        method: 'POST',
        body: payload,
        headers: { 'Idempotency-Key': idempotencyKey },
        signal,
      });
      return validateAgentRunResponse(res);
    },

    async rejectRun(runId, payload, signal) {
      if (!payload?.reason || String(payload.reason).trim().length < 5) {
        throw new ApiError({
          status: 400,
          code: 'VALIDATION_ERROR',
          message: 'Rejection reason (at least 5 characters) is required.',
        });
      }
      if (useSimulation) return simStore.rejectRun(runId, payload);
      const res = await apiRequest(`/agent-runs/${encodeURIComponent(runId)}/reject/`, {
        method: 'POST',
        body: payload,
        signal,
      });
      return validateAgentRunResponse(res);
    },

    async retryRun(runId, signal) {
      if (useSimulation) return simStore.retryRun(runId);
      const res = await apiRequest(`/agent-runs/${encodeURIComponent(runId)}/retry/`, {
        method: 'POST',
        signal,
      });
      return validateAgentRunResponse(res);
    },
  };
}
