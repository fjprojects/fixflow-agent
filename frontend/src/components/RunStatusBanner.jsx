import { AlertCircle, ShieldAlert, XCircle, RotateCcw, FlaskConical } from 'lucide-react';
import { AGENT_STATES } from '../types/agent';

export function RunStatusBanner({ run, apiError, onRetry }) {
  if (apiError) {
    return (
      <div
        role="alert"
        className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-200"
      >
        <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden="true" />
        <div>
          <p className="font-semibold">API Communication Error</p>
          <p className="mt-0.5 text-xs text-rose-700 dark:text-rose-300">{apiError}</p>
        </div>
      </div>
    );
  }

  if (!run) return null;

  return (
    <div className="space-y-3">
      {run.is_simulated && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
          <FlaskConical className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden="true" />
          <div>
            <span className="font-semibold">DEMO MODE Run:</span> Responses are simulated locally
            to preview the UI workflow. No PostgreSQL writes or real Resend emails are executed.
          </div>
        </div>
      )}

      {run.state === AGENT_STATES.AWAITING_APPROVAL && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-100"
        >
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden="true" />
          <div>
            <p className="font-semibold">Human Approval Required</p>
            <p className="mt-0.5 text-xs text-amber-900 dark:text-amber-200">
              Execution is paused before work order finalization. Review the draft below and explicitly
              choose whether to authorize notification email dispatch.
            </p>
          </div>
        </div>
      )}

      {run.state === AGENT_STATES.REJECTED && (
        <div className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-100">
          <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden="true" />
          <div>
            <p className="font-semibold">Draft Work Order Rejected</p>
            <p className="mt-0.5 text-xs text-rose-800 dark:text-rose-200">
              Reason: {run.approval?.operator_notes || 'Rejected by operator.'} No work order was finalized and no email was sent.
            </p>
          </div>
        </div>
      )}

      {run.state === AGENT_STATES.FAILED && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-900 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-100">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden="true" />
            <div>
              <p className="font-semibold">Agent Run Failed</p>
              <p className="mt-0.5 text-xs text-rose-800 dark:text-rose-200">
                {run.error?.message || 'An unexpected error interrupted execution. Partial trace is preserved below.'}
              </p>
            </div>
          </div>
          {onRetry && (
            <button
              type="button"
              onClick={() => onRetry(run.id)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-medium text-rose-800 hover:bg-rose-100 dark:border-rose-700 dark:bg-slate-900 dark:text-rose-200"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Retry Run</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
