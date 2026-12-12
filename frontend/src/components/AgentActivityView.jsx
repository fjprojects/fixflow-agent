import { Activity, RotateCcw, AlertTriangle, CheckCircle2, RefreshCw } from 'lucide-react';
import { AGENT_STATES } from '../types/agent';
import { AgentPlanPanel } from './AgentPlanPanel';
import { ToolExecutionTrace } from './ToolExecutionTrace';
import { VerificationPanel } from './VerificationPanel';
import { StateBadge } from './StateBadge';

export function AgentActivityView({
  complaints = [],
  runCache = {},
  activeRun,
  onSelectRun,
  onRetry,
  onRetryNotification,
  isActing,
}) {
  const inspectedRuns = Object.values(runCache);
  const inspected = activeRun || inspectedRuns[0] || null;
  const canRetryNotification =
    inspected?.state === AGENT_STATES.FAILED &&
    Boolean(
      inspected?.error?.details?.notification_retry_available ||
        inspected?.error?.code === 'EMAIL_DISPATCH_FAILED' ||
        inspected?.final_result?.email_status === 'failed'
    );

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-white">
          Agent Activity &amp; Audit Trace
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Inspect Gemini plans, tool calls, tool outputs, failures, recovery retries, human approvals, and verified outcomes.
        </p>
      </div>

      {/* Selector strip for runs */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-2 flex items-center gap-2">
          <Activity className="h-4 w-4 text-slate-500" aria-hidden="true" />
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            Select Agent Run to Audit ({complaints.length} available)
          </span>
        </div>

        {complaints.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            No agent runs exist yet. Submit a complaint to observe live agent planning and tool calls.
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {complaints.map((c) => {
              const runId = c.latest_run?.id;
              const isCurrent = runId && runId === inspected?.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => runId && onSelectRun(runId)}
                  className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs transition ${
                    isCurrent
                      ? 'border-slate-900 bg-slate-900 text-white dark:border-indigo-500 dark:bg-indigo-600'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                  }`}
                >
                  <span className="font-medium">{c.building}</span>
                  {c.latest_run?.state && <StateBadge state={c.latest_run.state} />}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {inspected ? (
        <div className="space-y-5">
          {/* Failures & Recovery */}
          {inspected.state === AGENT_STATES.FAILED && (
            <div
              className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 text-xs ${
                canRetryNotification
                  ? 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-100'
                  : 'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-200'
              }`}
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle
                  className={`mt-0.5 h-4 w-4 shrink-0 ${
                    canRetryNotification ? 'text-amber-600' : 'text-rose-600'
                  }`}
                  aria-hidden="true"
                />
                <div>
                  <p className="font-semibold">
                    {canRetryNotification
                      ? 'Partial Execution Failure — Work Order Saved, Email Dispatch Failed'
                      : 'Recorded Failure'}
                  </p>
                  <p className="mt-0.5">{inspected.error?.message || 'Run halted due to execution error.'}</p>
                </div>
              </div>
              {canRetryNotification && onRetryNotification ? (
                <button
                  type="button"
                  disabled={isActing}
                  onClick={() => onRetryNotification(inspected.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-700 px-3 py-1.5 font-semibold text-white hover:bg-amber-800 disabled:opacity-60"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${isActing ? 'animate-spin' : ''}`} aria-hidden="true" />
                  <span>Retry Notification Email Only</span>
                </button>
              ) : (
                onRetry && (
                  <button
                    type="button"
                    disabled={isActing}
                    onClick={() => onRetry(inspected.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-1.5 font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-60 dark:border-rose-700 dark:bg-slate-900 dark:text-rose-200"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Attempt Recovery Retry</span>
                  </button>
                )
              )}
            </div>
          )}

          {/* Approval & Final Outcome Summary */}
          <div className="grid gap-4 md:grid-cols-2">
            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">User Approval Record</h3>
              {inspected.approval ? (
                <dl className="mt-3 space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                  <div>
                    <strong className="text-slate-900 dark:text-white">Decision:</strong>{' '}
                    {inspected.approval.decision}
                  </div>
                  <div>
                    <strong className="text-slate-900 dark:text-white">Operator:</strong>{' '}
                    {inspected.approval.decided_by}
                  </div>
                  <div>
                    <strong className="text-slate-900 dark:text-white">Email Authorized:</strong>{' '}
                    {inspected.approval.send_email_authorized ? 'Yes' : 'No'}
                  </div>
                  {inspected.approval.operator_notes && (
                    <div>
                      <strong className="text-slate-900 dark:text-white">Notes:</strong>{' '}
                      {inspected.approval.operator_notes}
                    </div>
                  )}
                </dl>
              ) : (
                <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                  No approval decision recorded yet.
                </p>
              )}
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Verified Outcome</h3>
              {inspected.final_result ? (
                <div className="mt-3 space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                  {inspected.state === AGENT_STATES.FAILED || inspected.final_result.email_status === 'failed' ? (
                    <div className="flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-400">
                      <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                      <span>{inspected.final_result.work_order_number} (Partial Failure)</span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      <span>{inspected.final_result.work_order_number}</span>
                    </div>
                  )}
                  <p>{inspected.final_result.summary}</p>
                  <p>Email Status: {inspected.final_result.email_status}</p>
                </div>
              ) : (
                <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                  Run has not reached verified completion.
                </p>
              )}
            </section>
          </div>

          <div className="grid gap-5 xl:grid-cols-2">
            <AgentPlanPanel plan={inspected.plan} />
            <ToolExecutionTrace toolExecutions={inspected.tool_executions} />
          </div>

          <VerificationPanel verification={inspected.verification} />
        </div>
      ) : null}
    </div>
  );
}
