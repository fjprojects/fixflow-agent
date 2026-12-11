import { useCallback, useEffect, useRef, useState } from 'react';
import { ACTIVE_POLLING_STATES } from '../types/agent';

export function useAgentRun(service, { pollIntervalMs = 1000 } = {}) {
  const [healthStatus, setHealthStatus] = useState(null);
  const [complaints, setComplaints] = useState([]);
  const [workOrders, setWorkOrders] = useState([]);
  const [runCache, setRunCache] = useState({});
  const [activeRun, setActiveRun] = useState(null);
  const [activeRunId, setActiveRunId] = useState(null);
  const [isLoadingDashboard, setIsLoadingDashboard] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isActing, setIsActing] = useState(false);
  const [apiError, setApiError] = useState('');

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const cacheRun = useCallback((snapshot) => {
    if (!snapshot?.id) return;
    setRunCache((prev) => ({ ...prev, [snapshot.id]: snapshot }));
  }, []);

  const refreshHealth = useCallback(async () => {
    try {
      const res = await service.checkHealth();
      if (mountedRef.current) {
        setHealthStatus(res);
      }
      return res;
    } catch {
      if (mountedRef.current) {
        setHealthStatus({ status: 'offline' });
      }
      return { status: 'offline' };
    }
  }, [service]);

  const refreshComplaints = useCallback(async () => {
    try {
      const data = await service.listComplaints({ limit: 50 });
      if (mountedRef.current) {
        setComplaints(Array.isArray(data?.results) ? data.results : []);
      }
      return data;
    } catch (err) {
      if (mountedRef.current && err?.name !== 'AbortError') {
        setApiError(err?.message || 'Unable to load complaints.');
      }
      return null;
    }
  }, [service]);

  const refreshWorkOrders = useCallback(async () => {
    try {
      const data = await service.listWorkOrders({ limit: 50 });
      if (mountedRef.current) {
        setWorkOrders(Array.isArray(data?.results) ? data.results : []);
      }
      return data;
    } catch (err) {
      if (mountedRef.current && err?.name !== 'AbortError') {
        setApiError(err?.message || 'Unable to load work orders.');
      }
      return null;
    }
  }, [service]);

  const refreshAll = useCallback(async () => {
    setIsLoadingDashboard(true);
    setApiError('');
    try {
      await Promise.all([refreshHealth(), refreshComplaints(), refreshWorkOrders()]);
    } finally {
      if (mountedRef.current) setIsLoadingDashboard(false);
    }
  }, [refreshHealth, refreshComplaints, refreshWorkOrders]);

  useEffect(() => {
    setRunCache({});
    refreshAll();
  }, [refreshAll]);

  const fetchRunSnapshot = useCallback(
    async (runId) => {
      try {
        const snapshot = await service.getAgentRun(runId);
        if (!mountedRef.current) return null;
        setActiveRun(snapshot);
        cacheRun(snapshot);
        setApiError('');
        refreshComplaints();
        if (snapshot.state === 'COMPLETED') {
          refreshWorkOrders();
        }
        return snapshot;
      } catch (err) {
        if (mountedRef.current && err?.name !== 'AbortError') {
          setApiError(err?.message || 'Failed to fetch agent run status.');
        }
        return null;
      }
    },
    [service, cacheRun, refreshComplaints, refreshWorkOrders]
  );

  // Poll while the active run is in a non-paused, non-terminal state
  useEffect(() => {
    if (!activeRunId || !activeRun) return undefined;
    if (!ACTIVE_POLLING_STATES.has(activeRun.state)) return undefined;

    const timer = setTimeout(() => {
      fetchRunSnapshot(activeRunId);
    }, pollIntervalMs);

    return () => clearTimeout(timer);
  }, [activeRunId, activeRun, pollIntervalMs, fetchRunSnapshot]);

  const submitComplaint = useCallback(
    async (payload) => {
      setIsSubmitting(true);
      setApiError('');
      try {
        const created = await service.createComplaint(payload);
        const runId = created.agent_run.id;
        setActiveRunId(runId);
        const initialSnapshot = await service.getAgentRun(runId);
        if (mountedRef.current) {
          setActiveRun(initialSnapshot);
          cacheRun(initialSnapshot);
          await refreshComplaints();
        }
        return initialSnapshot;
      } catch (err) {
        if (mountedRef.current) {
          setApiError(err?.message || 'Failed to submit complaint.');
        }
        return null;
      } finally {
        if (mountedRef.current) setIsSubmitting(false);
      }
    },
    [service, cacheRun, refreshComplaints]
  );

  const selectRun = useCallback(
    async (runId) => {
      setActiveRunId(runId);
      setApiError('');
      return fetchRunSnapshot(runId);
    },
    [fetchRunSnapshot]
  );

  const clearActiveRun = useCallback(() => {
    setActiveRunId(null);
    setActiveRun(null);
    setApiError('');
  }, []);

  const approveRun = useCallback(
    async (runId, payload) => {
      setIsActing(true);
      setApiError('');
      try {
        const updated = await service.approveRun(runId, payload);
        if (mountedRef.current) {
          setActiveRun(updated);
          cacheRun(updated);
          await Promise.all([refreshComplaints(), refreshWorkOrders()]);
        }
        return updated;
      } catch (err) {
        if (mountedRef.current) {
          setApiError(err?.message || 'Failed to approve work order.');
        }
        return null;
      } finally {
        if (mountedRef.current) setIsActing(false);
      }
    },
    [service, cacheRun, refreshComplaints, refreshWorkOrders]
  );

  const rejectRun = useCallback(
    async (runId, payload) => {
      setIsActing(true);
      setApiError('');
      try {
        const updated = await service.rejectRun(runId, payload);
        if (mountedRef.current) {
          setActiveRun(updated);
          cacheRun(updated);
          await refreshComplaints();
        }
        return updated;
      } catch (err) {
        if (mountedRef.current) {
          setApiError(err?.message || 'Failed to reject draft work order.');
        }
        return null;
      } finally {
        if (mountedRef.current) setIsActing(false);
      }
    },
    [service, cacheRun, refreshComplaints]
  );

  const retryRun = useCallback(
    async (runId) => {
      setIsActing(true);
      setApiError('');
      try {
        const updated = await service.retryRun(runId);
        if (mountedRef.current) {
          setActiveRun(updated);
          cacheRun(updated);
          await refreshComplaints();
        }
        return updated;
      } catch (err) {
        if (mountedRef.current) {
          setApiError(err?.message || 'Failed to retry run.');
        }
        return null;
      } finally {
        if (mountedRef.current) setIsActing(false);
      }
    },
    [service, cacheRun, refreshComplaints]
  );

  return {
    healthStatus,
    complaints,
    workOrders,
    runCache,
    activeRun,
    isLoadingDashboard,
    isSubmitting,
    isActing,
    apiError,
    setApiError,
    submitComplaint,
    selectRun,
    clearActiveRun,
    approveRun,
    rejectRun,
    retryRun,
    refreshHealth,
    refreshAll,
  };
}
