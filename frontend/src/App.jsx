import { useMemo, useState } from 'react';
import { createFixflowService, isDefaultMockMode } from './services/fixflowService';
import { useAgentRun } from './hooks/useAgentRun';
import { AppShell } from './components/AppShell';
import { WorkflowStepper } from './components/WorkflowStepper';
import { ComplaintIntakeForm } from './components/ComplaintIntakeForm';
import { RunHistorySidebar } from './components/RunHistorySidebar';
import { RunStatusBanner } from './components/RunStatusBanner';
import { AgentPlanPanel } from './components/AgentPlanPanel';
import { ToolExecutionTrace } from './components/ToolExecutionTrace';
import { ApprovalReviewCard } from './components/ApprovalReviewCard';
import { VerificationPanel } from './components/VerificationPanel';
import { FinalResultCard } from './components/FinalResultCard';
import { StateBadge } from './components/StateBadge';

export function App({ initialUseSimulation = isDefaultMockMode(), pollIntervalMs = 900, customService }) {
  const [useSimulation, setUseSimulation] = useState(initialUseSimulation);

  const service = useMemo(
    () => customService || createFixflowService({ useSimulation }),
    [customService, useSimulation]
  );

  const {
    healthStatus,
    complaints,
    activeRun,
    isSubmitting,
    isActing,
    apiError,
    submitComplaint,
    selectRun,
    clearActiveRun,
    approveRun,
    rejectRun,
    retryRun,
  } = useAgentRun(service, { pollIntervalMs });

  function handleToggleSimulation() {
    clearActiveRun();
    setUseSimulation((prev) => !prev);
  }

  return (
    <AppShell
      healthStatus={healthStatus}
      useSimulation={useSimulation}
      onToggleSimulation={handleToggleSimulation}
      onNewComplaint={clearActiveRun}
    >
      <div className="space-y-5">
        <WorkflowStepper run={activeRun} />

        <div className="grid gap-6 lg:grid-cols-12">
          <div className="lg:col-span-4 xl:col-span-3">
            <RunHistorySidebar
              complaints={complaints}
              activeRunId={activeRun?.id}
              onSelectRun={selectRun}
            />
          </div>

          <div className="space-y-5 lg:col-span-8 xl:col-span-9">
            <RunStatusBanner run={activeRun} apiError={apiError} onRetry={retryRun} />

            {!activeRun ? (
              <ComplaintIntakeForm
                onSubmit={submitComplaint}
                isSubmitting={isSubmitting}
                errorMessage={apiError}
              />
            ) : (
              <>
                <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <h2 className="text-base font-semibold text-slate-900">
                          {activeRun.complaint.building} — {activeRun.complaint.room_or_zone}
                        </h2>
                        <StateBadge state={activeRun.state} />
                      </div>
                      <p className="mt-1 text-xs text-slate-500">
                        Reported by {activeRun.complaint.reporter_name} ({activeRun.complaint.reporter_email}) ·{' '}
                        Category hint: {activeRun.complaint.category_hint} · Urgency hint:{' '}
                        {activeRun.complaint.urgency_hint}
                      </p>
                    </div>
                    <span className="font-mono text-[11px] text-slate-400">
                      Run {activeRun.id}
                    </span>
                  </div>
                  <p className="mt-3 rounded-lg bg-slate-50 p-3 text-sm text-slate-700 border border-slate-100">
                    {activeRun.complaint.description}
                  </p>
                </section>

                <FinalResultCard run={activeRun} onStartNew={clearActiveRun} />

                <ApprovalReviewCard
                  run={activeRun}
                  onApprove={approveRun}
                  onReject={rejectRun}
                  isActing={isActing}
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
    </AppShell>
  );
}

export default App;
