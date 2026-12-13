import { useEffect, useMemo, useState } from 'react';
import { createFixflowService, isDefaultMockMode } from './services/fixflowService';
import { useAgentRun } from './hooks/useAgentRun';
import { AGENT_STATES } from './types/agent';
import { AppShell } from './components/AppShell';
import { DashboardView } from './components/DashboardView';
import { WorkflowStepper } from './components/WorkflowStepper';
import { ExecutionTimeline } from './components/ExecutionTimeline';
import { ComplaintIntakeForm } from './components/ComplaintIntakeForm';
import { RunHistorySidebar } from './components/RunHistorySidebar';
import { RunStatusBanner } from './components/RunStatusBanner';
import { AgentPlanPanel } from './components/AgentPlanPanel';
import { ToolExecutionTrace } from './components/ToolExecutionTrace';
import { ApprovalReviewCard } from './components/ApprovalReviewCard';
import { VerificationPanel } from './components/VerificationPanel';
import { FinalResultCard } from './components/FinalResultCard';
import { ApprovalsView } from './components/ApprovalsView';
import { WorkOrdersView } from './components/WorkOrdersView';
import { ComplaintHistoryView } from './components/ComplaintHistoryView';
import { AgentActivityView } from './components/AgentActivityView';
import { StateBadge } from './components/StateBadge';
import { AuthGate } from './components/AuthGate';

export function App({
  initialUseSimulation = isDefaultMockMode(),
  initialTab = 'dashboard',
  pollIntervalMs = 900,
  customService,
}) {
  const [useSimulation, setUseSimulation] = useState(initialUseSimulation);
  const [activeTab, setActiveTab] = useState(initialTab);
  const [theme, setTheme] = useState(() => {
    if (typeof window !== 'undefined') {
      return window.localStorage.getItem('fixflow-theme') || 'light';
    }
    return 'light';
  });

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('dark', theme === 'dark');
    }
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('fixflow-theme', theme);
    }
  }, [theme]);

  const service = useMemo(
    () => customService || createFixflowService({ useSimulation }),
    [customService, useSimulation]
  );

  const {
    healthStatus,
    complaints,
    complaintsTotalCount,
    workOrders,
    runCache,
    activeRun,
    isLoadingDashboard,
    isSubmitting,
    isActing,
    apiError,
    apiErrorInfo,
    setApiError,
    approvalToken,
    setApprovalToken,
    requiresApprovalToken,
    submitComplaint,
    selectRun,
    clearActiveRun,
    approveRun,
    rejectRun,
    retryNotification,
    retryRun,
    refreshAll,
  } = useAgentRun(service, { pollIntervalMs });

  const pendingApprovalCount = useMemo(
    () => complaints.filter((c) => c.latest_run?.state === AGENT_STATES.AWAITING_APPROVAL).length,
    [complaints]
  );

  function handleToggleSimulation() {
    clearActiveRun();
    setUseSimulation((prev) => !prev);
  }

  function handleNewComplaintNav() {
    clearActiveRun();
    setApiError('');
    setActiveTab('new-complaint');
  }

  async function handleSubmitComplaint(payload) {
    const startedRun = await submitComplaint(payload);
    if (startedRun) {
      setActiveTab('execution');
    }
  }

  async function handleInspectRun(runId, targetTab = 'execution') {
    await selectRun(runId);
    setActiveTab(targetTab);
  }

  const requireLogin = String(import.meta.env.VITE_REQUIRE_LOGIN || '').toLowerCase() === 'true';

  return (
    <AuthGate enabled={requireLogin} onAuthenticated={refreshAll}>
    <AppShell
      activeTab={activeTab}
      onSelectTab={(tab) => {
        setApiError('');
        setActiveTab(tab);
      }}
      pendingApprovalCount={pendingApprovalCount}
      healthStatus={healthStatus}
      useSimulation={useSimulation}
      onToggleSimulation={handleToggleSimulation}
      onNewComplaint={handleNewComplaintNav}
      theme={theme}
      onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
    >
      {activeTab === 'dashboard' && (
        <DashboardView
          complaints={complaints}
          complaintsTotalCount={complaintsTotalCount}
          workOrders={workOrders}
          runCache={runCache}
          healthStatus={healthStatus}
          isLoading={isLoadingDashboard}
          apiError={apiError}
          apiErrorInfo={apiErrorInfo}
          onRefresh={refreshAll}
          onInspectRun={handleInspectRun}
          onNavigate={setActiveTab}
        />
      )}

      {activeTab === 'new-complaint' && (
        <div className="mx-auto max-w-3xl space-y-5">
          <WorkflowStepper run={null} />
          <ComplaintIntakeForm
            onSubmit={handleSubmitComplaint}
            isSubmitting={isSubmitting}
            errorMessage={apiError}
          />
        </div>
      )}

      {activeTab === 'execution' && (
        <div className="space-y-5">
          <WorkflowStepper run={activeRun} />

          <div className="grid gap-6 lg:grid-cols-12">
            <div className="lg:col-span-4 xl:col-span-3">
              <RunHistorySidebar
                complaints={complaints}
                activeRunId={activeRun?.id}
                onSelectRun={(runId) => selectRun(runId)}
              />
            </div>

            <div className="space-y-5 lg:col-span-8 xl:col-span-9">
              <RunStatusBanner
                run={activeRun}
                apiError={apiError}
                apiErrorInfo={apiErrorInfo}
                onRetry={retryRun}
                onRetryNotification={retryNotification}
                isActing={isActing}
                approvalToken={approvalToken}
                onChangeApprovalToken={setApprovalToken}
                requiresApprovalToken={requiresApprovalToken}
              />

              {!activeRun ? (
                <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900">
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                    No Active Agent Run Selected
                  </h2>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Select a run from Recent Runs or submit a new campus complaint to watch the 9-step autonomous execution live.
                  </p>
                  <button
                    type="button"
                    onClick={handleNewComplaintNav}
                    className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500"
                  >
                    Submit New Complaint
                  </button>
                </div>
              ) : (
                <>
                  <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                            {activeRun.complaint.building} — {activeRun.complaint.room_or_zone}
                          </h2>
                          <StateBadge state={activeRun.state} />
                        </div>
                        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                          Reported by {activeRun.complaint.reporter_name} ({activeRun.complaint.reporter_email}) ·{' '}
                          Category: {activeRun.complaint.category_hint} · Urgency:{' '}
                          {activeRun.complaint.urgency_hint}
                        </p>
                      </div>
                      <span className="font-mono text-[11px] text-slate-400">
                        Run {activeRun.id}
                      </span>
                    </div>
                    <p className="mt-3 rounded-lg border border-slate-100 bg-slate-50 p-3 text-sm text-slate-700 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-200">
                      {activeRun.complaint.description}
                    </p>
                  </section>

                  <ExecutionTimeline run={activeRun} />

                  <FinalResultCard
                    run={activeRun}
                    onStartNew={handleNewComplaintNav}
                    onRetryNotification={retryNotification}
                    isActing={isActing}
                  />

                  <ApprovalReviewCard
                    run={activeRun}
                    onApprove={approveRun}
                    onReject={rejectRun}
                    isActing={isActing}
                    apiErrorInfo={apiErrorInfo}
                    approvalToken={approvalToken}
                    onChangeApprovalToken={setApprovalToken}
                    requiresApprovalToken={requiresApprovalToken}
                  />

                  <div className="grid gap-5 xl:grid-cols-2">
                    <AgentPlanPanel plan={activeRun.plan} />
                    <ToolExecutionTrace toolExecutions={activeRun.tool_executions} />
                  </div>

                  <VerificationPanel verification={activeRun.verification} />
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'approvals' && (
        <ApprovalsView
          complaints={complaints}
          activeRun={activeRun}
          onSelectRun={(runId) => selectRun(runId)}
          onApprove={approveRun}
          onReject={rejectRun}
          onRetry={retryRun}
          onRetryNotification={retryNotification}
          onStartNew={handleNewComplaintNav}
          isActing={isActing}
          apiError={apiError}
          apiErrorInfo={apiErrorInfo}
          approvalToken={approvalToken}
          onChangeApprovalToken={setApprovalToken}
          requiresApprovalToken={requiresApprovalToken}
        />
      )}

      {activeTab === 'work-orders' && (
        <WorkOrdersView
          workOrders={workOrders}
          runCache={runCache}
          onInspectRun={handleInspectRun}
          onRefresh={refreshAll}
          isLoading={isLoadingDashboard}
        />
      )}

      {activeTab === 'history' && (
        <ComplaintHistoryView
          complaints={complaints}
          runCache={runCache}
          onInspectRun={handleInspectRun}
        />
      )}

      {activeTab === 'activity' && (
        <AgentActivityView
          complaints={complaints}
          runCache={runCache}
          activeRun={activeRun}
          onSelectRun={(runId) => selectRun(runId)}
          onRetry={retryRun}
          onRetryNotification={retryNotification}
          isActing={isActing}
        />
      )}
    </AppShell>
    </AuthGate>
  );
}

export default App;
