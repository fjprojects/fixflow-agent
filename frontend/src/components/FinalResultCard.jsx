import { AlertTriangle, CheckCircle2, Mail, MailX, PlusCircle, RefreshCw } from 'lucide-react';
import { AGENT_STATES } from '../types/agent';

export function FinalResultCard({ run, onStartNew, onRetryNotification, isActing }) {
  const result = run?.final_result;
  if (!result) return null;

  const isPartialFailure =
    run.state === AGENT_STATES.FAILED ||
    result.email_status === 'failed' ||
    run.error?.code === 'EMAIL_DISPATCH_FAILED';

  const canRetryNotification =
    isPartialFailure &&
    Boolean(
      run.error?.details?.notification_retry_available ||
        result.email_status === 'failed'
    );

  if (isPartialFailure) {
    return (
      <section
        aria-label="Partial execution result"
        className="rounded-xl border border-amber-300 bg-amber-50/80 p-5 shadow-sm dark:border-amber-700 dark:bg-amber-950/40"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle
              className="mt-0.5 h-6 w-6 shrink-0 text-amber-600 dark:text-amber-400"
              aria-hidden="true"
            />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-semibold text-amber-950 dark:text-amber-100">
                  Partial Execution: Work Order Saved ({result.work_order_number}) — Notification Failed
                </h3>
                {run.is_simulated && (
                  <span className="rounded bg-amber-200/80 px-2 py-0.5 text-[11px] font-semibold text-amber-950 dark:bg-amber-900 dark:text-amber-100">
                    DEMO MODE
                  </span>
                )}
              </div>
              <p className="mt-1 text-sm text-amber-900 dark:text-amber-200">
                {run.error?.message || result.summary}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canRetryNotification && onRetryNotification && (
              <button
                type="button"
                disabled={isActing}
                onClick={() => onRetryNotification(run.id)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-700 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-amber-800 disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isActing ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span>{isActing ? 'Retrying Notification...' : 'Retry Notification Email Only'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onStartNew}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs font-medium text-amber-950 hover:bg-amber-100 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-100"
            >
              <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" />
              <span>New Complaint</span>
            </button>
          </div>
        </div>

        <div className="mt-4 grid gap-3 text-xs sm:grid-cols-3">
          <div className="rounded-lg border border-amber-200 bg-white p-3 dark:border-amber-800/70 dark:bg-slate-900">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Persisted Work Order
            </span>
            <p className="mt-1 font-mono font-semibold text-slate-900 dark:text-white">
              {result.work_order_number}
            </p>
          </div>

          <div className="rounded-lg border border-amber-200 bg-white p-3 dark:border-amber-800/70 dark:bg-slate-900">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Email Dispatch
            </span>
            <div className="mt-1 flex items-center gap-1.5 font-semibold text-rose-700 dark:text-rose-400">
              <MailX className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Failed (Work order preserved)</span>
            </div>
          </div>

          <div className="rounded-lg border border-amber-200 bg-white p-3 dark:border-amber-800/70 dark:bg-slate-900">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Last Attempt
            </span>
            <p className="mt-1 font-mono text-slate-700 dark:text-slate-300">
              {new Date(result.completed_at).toLocaleString()}
            </p>
          </div>
        </div>
      </section>
    );
  }

  const emailSent = result.email_status === 'sent';
  const emailId = run?.email_preview?.provider_message_id;

  return (
    <section
      aria-label="Final work order result"
      className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-5 shadow-sm dark:border-emerald-800 dark:bg-emerald-950/30"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Work Order Finalized: {result.work_order_number}
              </h3>
              {run.is_simulated && (
                <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                  DEMO MODE
                </span>
              )}
            </div>
            <p className="mt-1 text-sm text-slate-700 dark:text-slate-200">{result.summary}</p>
          </div>
        </div>

        <button
          type="button"
          onClick={onStartNew}
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500"
        >
          <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" />
          <span>New Complaint</span>
        </button>
      </div>

      <div className="mt-4 grid gap-3 text-xs sm:grid-cols-3">
        <div className="rounded-lg border border-emerald-200 bg-white p-3 dark:border-emerald-800/70 dark:bg-slate-900">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Work Order Number
          </span>
          <p className="mt-1 font-mono font-semibold text-slate-900 dark:text-white">{result.work_order_number}</p>
        </div>

        <div className="rounded-lg border border-emerald-200 bg-white p-3 dark:border-emerald-800/70 dark:bg-slate-900">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Email Dispatch
          </span>
          <div className="mt-1 flex items-center gap-1.5 font-medium text-slate-900 dark:text-white">
            {emailSent ? (
              <>
                <Mail className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                <span>Sent ({emailId || 'verified'})</span>
              </>
            ) : (
              <>
                <MailX className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                <span>Not Sent ({result.email_status})</span>
              </>
            )}
          </div>
        </div>

        <div className="rounded-lg border border-emerald-200 bg-white p-3 dark:border-emerald-800/70 dark:bg-slate-900">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Completed At
          </span>
          <p className="mt-1 font-mono text-slate-700 dark:text-slate-300">
            {new Date(result.completed_at).toLocaleString()}
          </p>
        </div>
      </div>
    </section>
  );
}
