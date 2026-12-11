import { apiRequest, generateIdempotencyKey } from './apiClient';
import { createSimulationStore } from './mockSimulation';

const defaultSimStore = createSimulationStore();

export function isDefaultMockMode() {
  return String(import.meta.env.VITE_USE_MOCK_API || '').toLowerCase() === 'true';
}

/**
 * Unified service facade supporting both the live Django REST Framework API
 * and an explicit local simulation store for offline frontend testing.
 */
export function createFixflowService({ useSimulation = isDefaultMockMode(), simStore = defaultSimStore } = {}) {
  return {
    useSimulation,

    async checkHealth(signal) {
      if (useSimulation) return simStore.checkHealth();
      return apiRequest('/health/', { signal });
    },

    async createComplaint(payload, signal) {
      if (useSimulation) return simStore.createComplaint(payload);
      return apiRequest('/complaints/', { method: 'POST', body: payload, signal });
    },

    async listComplaints(params = {}, signal) {
      if (useSimulation) return simStore.listComplaints(params);
      const search = new URLSearchParams();
      if (params.limit) search.set('limit', String(params.limit));
      if (params.offset) search.set('offset', String(params.offset));
      if (params.state) search.set('state', params.state);
      const qs = search.toString();
      return apiRequest(`/complaints/${qs ? `?${qs}` : ''}`, { signal });
    },

    async getAgentRun(runId, signal) {
      if (useSimulation) return simStore.getAgentRun(runId);
      return apiRequest(`/agent-runs/${encodeURIComponent(runId)}/`, { signal });
    },

    async approveRun(runId, payload, { idempotencyKey = generateIdempotencyKey(), signal } = {}) {
      if (typeof payload?.send_email !== 'boolean') {
        throw new Error('Explicit boolean send_email choice is required before approval.');
      }
      if (useSimulation) return simStore.approveRun(runId, payload);
      return apiRequest(`/agent-runs/${encodeURIComponent(runId)}/approve/`, {
        method: 'POST',
        body: payload,
        headers: { 'Idempotency-Key': idempotencyKey },
        signal,
      });
    },

    async rejectRun(runId, payload, signal) {
      if (useSimulation) return simStore.rejectRun(runId, payload);
      return apiRequest(`/agent-runs/${encodeURIComponent(runId)}/reject/`, {
        method: 'POST',
        body: payload,
        signal,
      });
    },

    async retryRun(runId, signal) {
      if (useSimulation) return simStore.retryRun(runId);
      return apiRequest(`/agent-runs/${encodeURIComponent(runId)}/retry/`, {
        method: 'POST',
        signal,
      });
    },
  };
}
