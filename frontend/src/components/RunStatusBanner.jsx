import { AlertCircle, ShieldAlert, XCircle, RotateCcw, FlaskConical, RefreshCw } from 'lucide-react';
import { AGENT_STATES } from '../types/agent';
import { OperatorTokenPrompt } from './OperatorTokenPrompt';

function getErrorHeading(status, code, message = '') {
  if (status === 400) return 'Validation Error (HTTP 400)';
  if (status === 401) return 'Authentication Required (HTTP 401)';
  if (status === 403) return 'Approval Authorization Denied (HTTP 403)';
  if (status === 409) {
    if (code === 'DUPLICATE_WORK_ORDER' || /duplicate/i.test(message)) {
      return 'Duplicate Work Order Blocked (HTTP 409)';
    }
    return 'Run State Conflict (HTTP 409)';
  }
  if (status === 429) return 'Rate Limit Exceeded (HTTP 429)';
  if (status === 503) return 'Backend Service Unavailable / Degraded (HTTP 503)';
  if (status === 408) return 'Request Timeout (HTTP 408)';
  return 'API Communication Error';
}

export function RunStatusBanner({
  run,
  apiError,
  apiErrorInfo,
  onRetry,
  onRetryNotification,
  isActing,
  approvalToken = '',
  onChangeApprovalToken,
  requiresApprovalToken = false,
}) {
  const status = apiErrorInfo?.status;
  const isDuplicateConflict =
    status === 409 &&
    (apiErrorInfo?.code === 'DUPLICATE_WORK_ORDER' || /duplicate/i.test(apiErrorInfo?.message || ''));
  const showAuthPrompt =
    (requiresApprovalToken || status === 401 || status === 403) && Boolean(onChangeApprovalToken);

  const canRetryNotification =
    run?.state === AGENT_STATES.FAILED &&
    Boolean(
      run?.error?.details?.notification_retry_available ||
        run?.error?.code === 'EMAIL_DISPATCH_FAILED' ||
        run?.final_result?.email_status === 'failed'
    );

  return (
    <div className="space-y-3">
      {apiError && (
        <div
          role="alert"
          className={`space-y-3 rounded-xl border p-4 text-sm ${
            status === 409 || status === 429 || status === 503
              ? 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-100'
              : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-200'
          }`}
        >
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <div className="space-y-1">
              <p className="font-semibold">
                {getErrorHeading(status, apiErrorInfo?.code, apiErrorInfo?.message)}
              </p>
              <p className="text-xs opacity-90">{apiError}</p>
              {isDuplicateConflict && (
                <div className="space-y-1 text-[11px] opacity-90">
                  <p>
                    A duplicate work order already exists for this location and category. Review the
                    existing match below or provide an exceptional override justification.
                  </p>
                  {Array.isArray(apiErrorInfo?.details?.matched_work_orders) &&
                    apiErrorInfo.details.matched_work_orders.length > 0 && (
                      <p className="font-mono font-semibold">
                        Existing match(es):{' '}
                        {apiErrorInfo.details.matched_work_orders
                          .map((m) => `${m.work_order_number} (${m.status || 'OPEN'})`)
                          .join(', ')}
                      </p>
                    )}
                </div>
              )}
              {status === 409 && !isDuplicateConflict && (
                <p className="text-[11px] opacity-80">
                  The run snapshot has been refreshed from the server to reflect the latest authoritative state.
                </p>
              )}
              {status === 429 && (
                <p className="text-[11px] opacity-80">
                  {apiErrorInfo?.retryAfterSeconds
                    ? `Wait ${apiErrorInfo.retryAfterSeconds} seconds before trying again.`
                    : 'Please wait briefly before repeating this request.'}
                </p>
              )}
            </div>
          </div>

          {showAuthPrompt && (
            <OperatorTokenPrompt
              approvalToken={approvalToken}
              onChangeApprovalToken={onChangeApprovalToken}
            />
          )}
        </div>
      )}

      {!apiError && showAuthPrompt && (
        <OperatorTokenPrompt
          approvalToken={approvalToken}
          onChangeApprovalToken={onChangeApprovalToken}
        />
      )}

      {run?.is_simulated && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
          <FlaskConical className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden="true" />
          <div>
            <span className="font-semibold">DEMO MODE Run:</span> Responses are simulated locally
            to preview the UI workflow. No PostgreSQL writes or real Resend emails are executed.
          </div>
        </div>
      )}

      {run?.state === AGENT_STATES.AWAITING_APPROVAL && (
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

      {run?.state === AGENT_STATES.REJECTED && (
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

      {run?.state === AGENT_STATES.FAILED && !canRetryNotification && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-900 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-100">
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
              disabled={isActing}
              onClick={() => onRetry(run.id)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-medium text-rose-800 hover:bg-rose-100 disabled:opacity-60 dark:border-rose-700 dark:bg-slate-900 dark:text-rose-200"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Retry Run</span>
            </button>
          )}
        </div>
      )}

      {canRetryNotification && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-100">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden="true" />
            <div>
              <p className="font-semibold">Partial Failure — Work Order Saved, Email Dispatch Failed</p>
              <p className="mt-0.5 text-xs text-amber-900 dark:text-amber-200">
                {run.error?.message ||
                  'The work order is preserved in PostgreSQL. Retrying notification will only resend the email without recreating the work order.'}
              </p>
            </div>
          </div>
          {onRetryNotification && (
            <button
              type="button"
              disabled={isActing}
              onClick={() => onRetryNotification(run.id)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isActing ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Retry Notification Email Only</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
