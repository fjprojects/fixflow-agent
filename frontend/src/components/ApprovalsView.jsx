import { ShieldCheck, ArrowRight } from 'lucide-react';
import { AGENT_STATES } from '../types/agent';
import { ApprovalReviewCard } from './ApprovalReviewCard';
import { FinalResultCard } from './FinalResultCard';
import { RunStatusBanner } from './RunStatusBanner';
import { StateBadge } from './StateBadge';

export function ApprovalsView({
  complaints = [],
  activeRun,
  onSelectRun,
  onApprove,
  onReject,
  onRetry,
  onRetryNotification,
  onStartNew,
  isActing,
  apiError,
  apiErrorInfo,
  approvalToken,
  onChangeApprovalToken,
  requiresApprovalToken,
}) {
  const awaitingList = complaints.filter(
    (c) => c.latest_run?.state === AGENT_STATES.AWAITING_APPROVAL
  );

  const selectedRunIsAwaiting = activeRun?.state === AGENT_STATES.AWAITING_APPROVAL;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-white">
          Human Approval Queue
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          All external email dispatches and final work-order creations require explicit operator confirmation here.
        </p>
      </div>

      <RunStatusBanner
        run={activeRun}
        apiError={apiError}
        apiErrorInfo={apiErrorInfo}
        onRetry={onRetry}
        onRetryNotification={onRetryNotification}
        isActing={isActing}
        approvalToken={approvalToken}
        onChangeApprovalToken={onChangeApprovalToken}
        requiresApprovalToken={requiresApprovalToken}
      />

      <div className="grid gap-6 lg:grid-cols-12">
        <aside className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900 lg:col-span-4">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-amber-600" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Pending Reviews
              </h3>
            </div>
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-200">
              {awaitingList.length}
            </span>
          </div>

          {awaitingList.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
              No runs are currently paused at AWAITING_APPROVAL.
            </p>
          ) : (
            <ul className="space-y-2">
              {awaitingList.map((item) => {
                const runId = item.latest_run?.id;
                const isSelected = runId && runId === activeRun?.id;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => runId && onSelectRun(runId)}
                      className={`w-full rounded-lg border p-3 text-left transition ${
                        isSelected
                          ? 'border-amber-500 bg-amber-50/70 dark:border-amber-600 dark:bg-amber-950/50'
                          : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900 dark:text-white">
                          {item.building}
                        </span>
                        <StateBadge state={item.latest_run.state} />
                      </div>
                      <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-300">
                        {item.room_or_zone}
                      </p>
                      <p className="mt-1 line-clamp-2 text-xs text-slate-500 dark:text-slate-400">
                        {item.description}
                      </p>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </aside>

        <div className="space-y-4 lg:col-span-8">
          {activeRun?.final_result && (
            <FinalResultCard
              run={activeRun}
              onStartNew={onStartNew}
              onRetryNotification={onRetryNotification}
              isActing={isActing}
            />
          )}
          {activeRun && (selectedRunIsAwaiting || activeRun.draft_work_order) ? (
            <ApprovalReviewCard
              run={activeRun}
              onApprove={onApprove}
              onReject={onReject}
              isActing={isActing}
              apiErrorInfo={apiErrorInfo}
              approvalToken={approvalToken}
              onChangeApprovalToken={onChangeApprovalToken}
              requiresApprovalToken={requiresApprovalToken}
            />
          ) : (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                {awaitingList.length > 0
                  ? 'Select a pending review on the left to inspect its draft work order.'
                  : 'All caught up — zero drafts awaiting approval.'}
              </p>
              {awaitingList.length > 0 && awaitingList[0]?.latest_run?.id && (
                <button
                  type="button"
                  onClick={() => onSelectRun(awaitingList[0].latest_run.id)}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-700"
                >
                  <span>Load Next Pending Draft</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
