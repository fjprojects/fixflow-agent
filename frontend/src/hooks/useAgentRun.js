import { useCallback, useEffect, useRef, useState } from 'react';
import { ACTIVE_POLLING_STATES } from '../types/agent';
import { generateIdempotencyKey } from '../services/apiClient';

function toErrorInfo(err, fallbackMessage) {
  return {
    status: typeof err?.status === 'number' ? err.status : null,
    code: err?.code || 'ERROR',
    message: err?.message || fallbackMessage,
    retryAfterSeconds: err?.retryAfterSeconds ?? null,
    details: err?.details ?? null,
  };
}

export function useAgentRun(service, { pollIntervalMs = 1000 } = {}) {
  const [healthStatus, setHealthStatus] = useState(null);
  const [complaints, setComplaints] = useState([]);
  const [complaintsTotalCount, setComplaintsTotalCount] = useState(0);
  const [workOrders, setWorkOrders] = useState([]);
  const [runCache, setRunCache] = useState({});
  const [activeRun, setActiveRun] = useState(null);
  const [activeRunId, setActiveRunId] = useState(null);
  const [isLoadingDashboard, setIsLoadingDashboard] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isActing, setIsActing] = useState(false);
  const [apiErrorInfo, setApiErrorInfo] = useState(null);

  // Security invariant: operator token lives strictly in React memory, never localStorage or VITE_*.
  const [approvalToken, setApprovalToken] = useState('');
  const [requiresApprovalToken, setRequiresApprovalToken] = useState(false);

  const approveIntentRef = useRef({ signature: '', key: '' });
  const notifyRetryIntentRef = useRef({ runId: '', key: '' });

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const clearError = useCallback(() => setApiErrorInfo(null), []);

  const setApiError = useCallback((msgOrInfo) => {
    if (!msgOrInfo) {
      setApiErrorInfo(null);
    } else if (typeof msgOrInfo === 'string') {
      setApiErrorInfo({ status: null, code: 'ERROR', message: msgOrInfo, retryAfterSeconds: null });
    } else {
      setApiErrorInfo(msgOrInfo);
    }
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
        const list = Array.isArray(data?.results) ? data.results : [];
        setComplaints(list);
        setComplaintsTotalCount(typeof data?.count === 'number' ? data.count : list.length);
      }
      return data;
    } catch (err) {
      if (mountedRef.current && err?.name !== 'AbortError') {
        setApiErrorInfo(toErrorInfo(err, 'Unable to load complaints.'));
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
        setApiErrorInfo(toErrorInfo(err, 'Unable to load work orders.'));
      }
      return null;
    }
  }, [service]);

  const refreshAll = useCallback(async () => {
    setIsLoadingDashboard(true);
    setApiErrorInfo(null);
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
    async (runId, { preserveError = false } = {}) => {
      try {
        const snapshot = await service.getAgentRun(runId);
        if (!mountedRef.current) return null;
        setActiveRun(snapshot);
        cacheRun(snapshot);
        if (!preserveError) setApiErrorInfo(null);
        refreshComplaints();
        if (snapshot.state === 'COMPLETED' || snapshot.final_result?.work_order_id) {
          refreshWorkOrders();
        }
        return snapshot;
      } catch (err) {
        if (mountedRef.current && err?.name !== 'AbortError' && !preserveError) {
          setApiErrorInfo(toErrorInfo(err, 'Failed to fetch agent run status.'));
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
      setApiErrorInfo(null);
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
          setApiErrorInfo(toErrorInfo(err, 'Failed to submit complaint.'));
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
      setApiErrorInfo(null);
      return fetchRunSnapshot(runId);
    },
    [fetchRunSnapshot]
  );

  const clearActiveRun = useCallback(() => {
    setActiveRunId(null);
    setActiveRun(null);
    setApiErrorInfo(null);
  }, []);

  const handleMutationError = useCallback(
    async (err, runId, fallbackMessage) => {
      const info = toErrorInfo(err, fallbackMessage);
      if (mountedRef.current) {
        setApiErrorInfo(info);
        if (err?.status === 401 || err?.status === 403) {
          setRequiresApprovalToken(true);
        }
      }
      if (err?.status === 409 && runId) {
        await fetchRunSnapshot(runId, { preserveError: true });
        await Promise.all([refreshComplaints(), refreshWorkOrders()]);
      }
    },
    [fetchRunSnapshot, refreshComplaints, refreshWorkOrders]
  );

  const approveRun = useCallback(
    async (runId, payload) => {
      setIsActing(true);
      setApiErrorInfo(null);

      // Reuse the exact same idempotency key if retrying the same approval intent (e.g. after timeout)
      const signature = JSON.stringify({ runId, payload });
      if (approveIntentRef.current.signature !== signature || !approveIntentRef.current.key) {
        approveIntentRef.current = {
          signature,
          key: generateIdempotencyKey(),
        };
      }
      const idempotencyKey = approveIntentRef.current.key;

      try {
        const updated = await service.approveRun(runId, payload, {
          idempotencyKey,
          approvalToken,
        });
        approveIntentRef.current = { signature: '', key: '' };
        if (mountedRef.current) {
          setRequiresApprovalToken(false);
          setActiveRun(updated);
          cacheRun(updated);
          await Promise.all([refreshComplaints(), refreshWorkOrders()]);
        }
        return updated;
      } catch (err) {
        await handleMutationError(err, runId, 'Failed to approve work order.');
        return null;
      } finally {
        if (mountedRef.current) setIsActing(false);
      }
    },
    [service, approvalToken, cacheRun, refreshComplaints, refreshWorkOrders, handleMutationError]
  );

  const rejectRun = useCallback(
    async (runId, payload) => {
      setIsActing(true);
      setApiErrorInfo(null);
      try {
        const updated = await service.rejectRun(runId, payload, { approvalToken });
        if (mountedRef.current) {
          setRequiresApprovalToken(false);
          setActiveRun(updated);
          cacheRun(updated);
          await refreshComplaints();
        }
        return updated;
      } catch (err) {
        await handleMutationError(err, runId, 'Failed to reject draft work order.');
        return null;
      } finally {
        if (mountedRef.current) setIsActing(false);
      }
    },
    [service, approvalToken, cacheRun, refreshComplaints, handleMutationError]
  );

  const retryNotification = useCallback(
    async (runId) => {
      setIsActing(true);
      setApiErrorInfo(null);

      if (notifyRetryIntentRef.current.runId !== runId || !notifyRetryIntentRef.current.key) {
        notifyRetryIntentRef.current = {
          runId,
          key: generateIdempotencyKey(),
        };
      }
      const idempotencyKey = notifyRetryIntentRef.current.key;

      try {
        const updated = await service.retryNotification(runId, {
          idempotencyKey,
          approvalToken,
        });
        notifyRetryIntentRef.current = { runId: '', key: '' };
        if (mountedRef.current) {
          setRequiresApprovalToken(false);
          setActiveRun(updated);
          cacheRun(updated);
          await Promise.all([refreshComplaints(), refreshWorkOrders()]);
        }
        return updated;
      } catch (err) {
        await handleMutationError(err, runId, 'Failed to retry notification email.');
        return null;
      } finally {
        if (mountedRef.current) setIsActing(false);
      }
    },
    [service, approvalToken, cacheRun, refreshComplaints, refreshWorkOrders, handleMutationError]
  );

  const retryRun = useCallback(
    async (runId) => {
      setIsActing(true);
      setApiErrorInfo(null);
      try {
        const updated = await service.retryRun(runId, { approvalToken });
        if (mountedRef.current) {
          setActiveRun(updated);
          cacheRun(updated);
          await Promise.all([refreshComplaints(), refreshWorkOrders()]);
        }
        return updated;
      } catch (err) {
        await handleMutationError(err, runId, 'Failed to retry run.');
        return null;
      } finally {
        if (mountedRef.current) setIsActing(false);
      }
    },
    [service, approvalToken, cacheRun, refreshComplaints, refreshWorkOrders, handleMutationError]
  );

  return {
    healthStatus,
    complaints,
    complaintsTotalCount,
    workOrders,
    runCache,
    activeRun,
    isLoadingDashboard,
    isSubmitting,
    isActing,
    apiError: apiErrorInfo?.message || '',
    apiErrorInfo,
    clearError,
    setApiError,
    approvalToken,
    setApprovalToken,
    requiresApprovalToken,
    setRequiresApprovalToken,
    submitComplaint,
    selectRun,
    clearActiveRun,
    approveRun,
    rejectRun,
    retryNotification,
    retryRun,
    refreshHealth,
    refreshAll,
  };
}
