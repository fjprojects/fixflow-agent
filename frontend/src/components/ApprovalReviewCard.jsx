import { useEffect, useState } from 'react';
import { AlertTriangle, Check, KeyRound, Mail, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import {
  AGENT_STATES,
  PRIORITY_LEVELS,
  extractDuplicateContext,
  getDepartmentLabel,
} from '../types/agent';
import { OperatorTokenPrompt } from './OperatorTokenPrompt';

export function ApprovalReviewCard({
  run,
  onApprove,
  onReject,
  isActing,
  apiErrorInfo = null,
  approvalToken = '',
  onChangeApprovalToken,
  requiresApprovalToken = false,
}) {
  const draft = run?.draft_work_order;
  const emailPreview = run?.email_preview;
  const isAwaiting = run?.state === AGENT_STATES.AWAITING_APPROVAL;

  const [priority, setPriority] = useState(draft?.priority || 'MEDIUM');
  const [assignedName, setAssignedName] = useState(draft?.assigned_to_name || '');
  const [assignedEmail, setAssignedEmail] = useState(draft?.assigned_to_email || '');
  const [safetyNotes, setSafetyNotes] = useState(draft?.safety_notes || '');
  const [approvedBy, setApprovedBy] = useState('Facilities Duty Manager');
  const [operatorNotes, setOperatorNotes] = useState('');
  // Safety default: NEVER authorize email dispatch automatically.
  const [sendEmail, setSendEmail] = useState(false);

  // Duplicate override state: blocked by default when duplicates exist
  const [overrideDuplicate, setOverrideDuplicate] = useState(false);
  const [overrideExplanation, setOverrideExplanation] = useState('');

  const [showTokenInput, setShowTokenInput] = useState(false);
  const [showConfirmApprove, setShowConfirmApprove] = useState(false);
  const [showRejectBox, setShowRejectBox] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [localError, setLocalError] = useState('');

  useEffect(() => {
    if (!draft) return;
    setPriority(draft.priority || 'MEDIUM');
    setAssignedName(draft.assigned_to_name || '');
    setAssignedEmail(draft.assigned_to_email || '');
    setSafetyNotes(draft.safety_notes || '');
    setSendEmail(false);
    setOverrideDuplicate(false);
    setOverrideExplanation('');
    setShowConfirmApprove(false);
    setShowRejectBox(false);
    setRejectReason('');
    setLocalError('');
  }, [run?.id, draft?.title]);

  useEffect(() => {
    if (requiresApprovalToken) {
      setShowTokenInput(true);
    }
  }, [requiresApprovalToken]);

  if (!draft) {
    return null;
  }

  const departmentLabel = getDepartmentLabel(draft.category);
  const dupContext = extractDuplicateContext(run, apiErrorInfo);
  const hasDuplicates = dupContext.hasDuplicates;
  const isOrdinaryApproveBlocked = isAwaiting && hasDuplicates && !overrideDuplicate;
  const effectiveOperatorNotes = hasDuplicates ? overrideExplanation.trim() : operatorNotes.trim();

  function handleRequestApproveConfirmation() {
    if (!approvedBy.trim()) {
      setLocalError('Approver name is required.');
      return;
    }
    if (hasDuplicates && !overrideDuplicate) {
      setLocalError(
        'Duplicate work order creation is blocked by default. Enable Exceptional Duplicate Override with an explanation, or reject this draft.'
      );
      return;
    }
    if (hasDuplicates && overrideDuplicate && !overrideExplanation.trim()) {
      setLocalError('A non-empty override explanation is required before approving a duplicate work order.');
      return;
    }
    setLocalError('');
    setShowRejectBox(false);
    setShowConfirmApprove(true);
  }

  async function handleConfirmedApprove() {
    setLocalError('');
    setShowConfirmApprove(false);
    await onApprove(run.id, {
      approved_by: approvedBy.trim(),
      send_email: sendEmail,
      overrides: {
        priority,
        assigned_to_name: assignedName.trim(),
        assigned_to_email: assignedEmail.trim(),
        safety_notes: safetyNotes.trim(),
      },
      operator_notes: effectiveOperatorNotes,
    });
  }

  async function handleRejectConfirm() {
    if (rejectReason.trim().length < 5) {
      setLocalError('Please provide a rejection reason (at least 5 characters).');
      return;
    }
    setLocalError('');
    await onReject(run.id, {
      rejected_by: approvedBy.trim() || 'Facilities Duty Manager',
      reason: rejectReason.trim(),
    });
  }

  return (
    <section
      aria-label="Draft work order and approval gate"
      className={`rounded-xl border bg-white p-5 shadow-sm dark:bg-slate-900 ${
        isAwaiting
          ? 'border-amber-300 ring-2 ring-amber-100 dark:border-amber-700 dark:ring-amber-900/40'
          : 'border-slate-200 dark:border-slate-800'
      }`}
    >
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              Draft Work Order &amp; Human Approval Gate
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {draft.building} — {draft.room_or_zone} · Target Department: {departmentLabel} · SLA:{' '}
              {draft.sla_target_minutes} min
            </p>
          </div>
        </div>
        <span className="rounded-md bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
          {draft.title}
        </span>
      </div>

      {/* Prominent Duplicate Prevention Warning */}
      {hasDuplicates && (
        <div
          role="region"
          aria-label="Duplicate work order warning"
          className="mb-4 space-y-3 rounded-xl border-2 border-rose-300 bg-rose-50/80 p-4 text-xs text-rose-950 dark:border-rose-700 dark:bg-rose-950/40 dark:text-rose-100"
        >
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden="true" />
            <div>
              <h4 className="text-sm font-semibold text-rose-950 dark:text-rose-100">
                Duplicate Work Order Warning — Approval Blocked by Default
              </h4>
              <p className="mt-1 text-xs text-rose-900 dark:text-rose-200">
                {dupContext.duplicateCount} prior incident match(es) detected at{' '}
                <strong>{dupContext.location}</strong>. Creating another work order may be unnecessary
                and risks dispatching duplicate maintenance crews for the same issue. A duplicate work
                order will <strong>not</strong> be created by default.
              </p>
            </div>
          </div>

          {dupContext.workOrders.length > 0 && (
            <div className="space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-rose-800 dark:text-rose-300">
                Existing Work Orders at This Location
              </p>
              <ul className="space-y-2">
                {dupContext.workOrders.map((wo) => (
                  <li
                    key={wo.work_order_id || wo.work_order_number}
                    className="rounded-lg border border-rose-200 bg-white p-3 text-xs text-slate-800 dark:border-rose-800/80 dark:bg-slate-900 dark:text-slate-200"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-bold text-slate-900 dark:text-white">
                        {wo.work_order_number}
                      </span>
                      <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200">
                        Status: {wo.status || 'OPEN'} · {wo.priority}
                      </span>
                    </div>
                    {wo.title && (
                      <p className="mt-1 font-medium text-slate-900 dark:text-white">{wo.title}</p>
                    )}
                    <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      Location:{' '}
                      {wo.building && wo.room_or_zone
                        ? `${wo.building} — ${wo.room_or_zone}`
                        : dupContext.location}{' '}
                      · Created: {wo.created_at ? new Date(wo.created_at).toLocaleString() : 'Recorded'}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {dupContext.activeRuns.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-rose-800 dark:text-rose-300">
                Active In-Progress Triage Runs
              </p>
              <ul className="space-y-1.5">
                {dupContext.activeRuns.map((ar) => (
                  <li
                    key={ar.run_id}
                    className="rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs text-slate-800 dark:border-rose-800/80 dark:bg-slate-900 dark:text-slate-200"
                  >
                    <span className="font-mono font-semibold">{ar.run_id}</span> · Status:{' '}
                    <strong>{ar.state}</strong> · Location: {dupContext.location}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {dupContext.priorComplaints.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-rose-800 dark:text-rose-300">
                Matching Prior Complaints
              </p>
              <ul className="space-y-1.5">
                {dupContext.priorComplaints.map((mc) => (
                  <li
                    key={mc.complaint_id}
                    className="rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs text-slate-700 dark:border-rose-800/80 dark:bg-slate-900 dark:text-slate-300"
                  >
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {dupContext.location}:
                    </span>{' '}
                    {mc.description_preview}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {dupContext.workOrders.length === 0 &&
            dupContext.activeRuns.length === 0 &&
            dupContext.priorComplaints.length === 0 && (
              <p className="rounded-lg border border-rose-200 bg-white p-2.5 text-xs text-slate-700 dark:border-rose-800 dark:bg-slate-900 dark:text-slate-300">
                Backend flagged <code>duplicate_matches: {dupContext.duplicateCount}</code> at{' '}
                {dupContext.location}. Inspect tool trace or complaint history for full record details.
              </p>
            )}
        </div>
      )}

      {/* Proposed Action & Consequences Summary */}
      <div className="mb-4 grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-800/50 sm:grid-cols-3">
        <div>
          <span className="font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Proposed Action
          </span>
          <p className="mt-1 font-medium text-slate-900 dark:text-white">
            Create {priority} work order &amp; assign to {assignedName || 'Unassigned'}
          </p>
        </div>
        <div>
          <span className="font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Target Department
          </span>
          <p className="mt-1 font-medium text-slate-900 dark:text-white">
            {departmentLabel} ({draft.category})
          </p>
        </div>
        <div>
          <span className="font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Potential Consequences
          </span>
          <p className="mt-1 text-slate-700 dark:text-slate-300">
            Persists work order in PostgreSQL, starts {draft.sla_target_minutes}-min SLA timer
            {sendEmail ? ', and dispatches Resend email externally.' : ' (no email sent).'}
          </p>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-800/40">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
            Work Order Draft Fields
          </h4>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="wo_priority" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Priority
              </label>
              <select
                id="wo_priority"
                disabled={!isAwaiting || isActing}
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs disabled:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:disabled:bg-slate-800"
              >
                {PRIORITY_LEVELS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="wo_assignee" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Assigned Technician
              </label>
              <input
                id="wo_assignee"
                type="text"
                disabled={!isAwaiting || isActing}
                value={assignedName}
                onChange={(e) => setAssignedName(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs disabled:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:disabled:bg-slate-800"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="wo_assignee_email" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Notification Recipient Email
              </label>
              <input
                id="wo_assignee_email"
                type="email"
                disabled={!isAwaiting || isActing}
                value={assignedEmail}
                onChange={(e) => setAssignedEmail(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs disabled:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:disabled:bg-slate-800"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="wo_safety_notes" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Safety &amp; Isolation Notes
              </label>
              <textarea
                id="wo_safety_notes"
                rows={2}
                disabled={!isAwaiting || isActing}
                value={safetyNotes}
                onChange={(e) => setSafetyNotes(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs disabled:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:disabled:bg-slate-800"
              />
            </div>
          </div>

          {Array.isArray(draft.action_items) && draft.action_items.length > 0 && (
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Proposed Action Checklist
              </span>
              <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-slate-700 dark:text-slate-300">
                {draft.action_items.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-800/40">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Mail className="h-4 w-4 text-slate-600 dark:text-slate-300" aria-hidden="true" />
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                Resend Email Preview
              </h4>
            </div>
            <span className="rounded border border-slate-200 bg-white px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
              {emailPreview?.status || 'not_sent'}
            </span>
          </div>

          {emailPreview ? (
            <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-3 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
              <p>
                <span className="font-semibold text-slate-900 dark:text-white">To:</span>{' '}
                {(assignedEmail ? [assignedEmail] : emailPreview.to || []).join(', ')}
              </p>
              {emailPreview.cc?.length > 0 && (
                <p>
                  <span className="font-semibold text-slate-900 dark:text-white">CC:</span>{' '}
                  {emailPreview.cc.join(', ')}
                </p>
              )}
              <p>
                <span className="font-semibold text-slate-900 dark:text-white">Subject:</span>{' '}
                {emailPreview.subject}
              </p>
              <pre className="whitespace-pre-wrap rounded border border-slate-100 bg-slate-50 p-2 font-sans text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
                {emailPreview.body_text}
              </pre>
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">No email preview drafted.</p>
          )}

          {isAwaiting && (
            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-100">
              <input
                type="checkbox"
                checked={sendEmail}
                disabled={isActing}
                onChange={(e) => {
                  setSendEmail(e.target.checked);
                  setShowConfirmApprove(false);
                }}
                className="mt-0.5 h-4 w-4 rounded border-amber-400 text-slate-900"
              />
              <span>
                <span className="font-semibold">
                  Authorize sending notification email via Resend API
                </span>
                <span className="block text-[11px] text-amber-900 dark:text-amber-200">
                  Leave unchecked to save the approved work order without dispatching any email.
                </span>
              </span>
            </label>
          )}
        </div>
      </div>

      {isAwaiting ? (
        <div className="mt-4 space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="approved_by" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Approving Operator
              </label>
              <input
                id="approved_by"
                type="text"
                value={approvedBy}
                disabled={isActing}
                onChange={(e) => setApprovedBy(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>

            {!hasDuplicates && (
              <div>
                <label htmlFor="operator_notes" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Operator Notes (optional)
                </label>
                <input
                  id="operator_notes"
                  type="text"
                  value={operatorNotes}
                  disabled={isActing}
                  onChange={(e) => setOperatorNotes(e.target.value)}
                  placeholder="e.g., Lab cleared; dispatch priority confirmed."
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
            )}
          </div>

          {/* Exceptional Duplicate Override Control */}
          {hasDuplicates && (
            <div className="space-y-3 rounded-lg border border-amber-300 bg-amber-50/70 p-3.5 text-xs dark:border-amber-700 dark:bg-amber-950/40">
              <label className="flex cursor-pointer items-start gap-2.5 text-amber-950 dark:text-amber-100">
                <input
                  type="checkbox"
                  checked={overrideDuplicate}
                  disabled={isActing}
                  onChange={(e) => {
                    setOverrideDuplicate(e.target.checked);
                    setShowConfirmApprove(false);
                    setLocalError('');
                  }}
                  className="mt-0.5 h-4 w-4 rounded border-amber-500 text-slate-900"
                />
                <span>
                  <span className="font-semibold">
                    Override duplicate block (exceptional approval)
                  </span>
                  <span className="block text-[11px] text-amber-900 dark:text-amber-200">
                    Ordinary approval is disabled while unresolved duplicates exist. Check this only if a separate work order is genuinely required.
                  </span>
                </span>
              </label>

              {overrideDuplicate && (
                <div>
                  <label
                    htmlFor="duplicate_override_reason"
                    className="block text-xs font-semibold text-amber-950 dark:text-amber-100"
                  >
                    Duplicate Override Explanation (required — submitted as operator_notes)
                  </label>
                  <textarea
                    id="duplicate_override_reason"
                    rows={2}
                    disabled={isActing}
                    value={overrideExplanation}
                    onChange={(e) => {
                      setOverrideExplanation(e.target.value);
                      if (localError) setLocalError('');
                    }}
                    placeholder="Explain why an additional work order is required despite existing match(es)..."
                    className="mt-1 w-full rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-amber-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
              )}
            </div>
          )}

          {onChangeApprovalToken && (
            <div>
              <button
                type="button"
                onClick={() => setShowTokenInput((prev) => !prev)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
              >
                <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {showTokenInput
                    ? 'Hide Operator Approval Token'
                    : approvalToken
                      ? 'Operator Token Set (in memory)'
                      : 'Enter Operator Approval Token (if backend requires X-Approval-Token)'}
                </span>
              </button>
              {showTokenInput && (
                <div className="mt-2">
                  <OperatorTokenPrompt
                    approvalToken={approvalToken}
                    onChangeApprovalToken={onChangeApprovalToken}
                  />
                </div>
              )}
            </div>
          )}

          {showConfirmApprove && (
            <div
              role="alertdialog"
              aria-label={
                hasDuplicates
                  ? 'Confirm duplicate override approval'
                  : 'Confirm irreversible approval action'
              }
              className="rounded-lg border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-100"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
                <div className="flex-1">
                  <p className="font-semibold">
                    {hasDuplicates
                      ? 'Confirm Exceptional Duplicate Override & Execution'
                      : 'Confirm Work Order Execution'}
                  </p>
                  <p className="mt-0.5">
                    This action cannot be undone. It will persist work order ({priority}) for{' '}
                    <strong>{assignedName || 'Unassigned'}</strong>
                    {hasDuplicates ? (
                      <>
                        {' '}
                        despite existing duplicate match(es) at <strong>{dupContext.location}</strong>{' '}
                        (override reason: &ldquo;{effectiveOperatorNotes}&rdquo;)
                      </>
                    ) : null}
                    {sendEmail
                      ? ` and immediately send a Resend email to ${assignedEmail || 'recipient'}.`
                      : ' without sending any external email.'}
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isActing}
                      onClick={handleConfirmedApprove}
                      className="rounded-lg bg-emerald-700 px-3.5 py-1.5 font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
                    >
                      {isActing ? 'Executing...' : 'Confirm & Execute'}
                    </button>
                    <button
                      type="button"
                      disabled={isActing}
                      onClick={() => setShowConfirmApprove(false)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    >
                      Go Back
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {showRejectBox && (
            <div className="space-y-2 rounded-lg border border-rose-200 bg-rose-50 p-3 dark:border-rose-800 dark:bg-rose-950/50">
              <label htmlFor="reject_reason" className="block text-xs font-semibold text-rose-900 dark:text-rose-200">
                Rejection Reason (required to halt without side effects)
              </label>
              <textarea
                id="reject_reason"
                rows={2}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Explain why this draft work order should not be executed..."
                className="w-full rounded-lg border border-rose-300 bg-white px-2.5 py-1.5 text-xs dark:border-rose-700 dark:bg-slate-900 dark:text-white"
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isActing}
                  onClick={handleRejectConfirm}
                  className="rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-800 disabled:opacity-60"
                >
                  Confirm Rejection
                </button>
                <button
                  type="button"
                  disabled={isActing}
                  onClick={() => setShowRejectBox(false)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {localError && (
            <p role="alert" className="text-xs font-medium text-rose-700 dark:text-rose-300">
              {localError}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-slate-600 dark:text-slate-400">
              {isOrdinaryApproveBlocked
                ? 'Blocked: duplicate work order exists. Reject draft or authorize an exceptional override.'
                : sendEmail
                  ? 'Approval will create the work order and authorize Resend email dispatch.'
                  : 'Approval will create the work order without sending any email.'}
            </span>

            <div className="flex items-center gap-2">
              {!showRejectBox && (
                <button
                  type="button"
                  disabled={isActing}
                  onClick={() => {
                    setShowConfirmApprove(false);
                    setShowRejectBox(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-2 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-60 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-300 dark:hover:bg-rose-950/60"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Reject Draft</span>
                </button>
              )}

              {!showConfirmApprove && (
                <button
                  type="button"
                  disabled={isOrdinaryApproveBlocked || isActing}
                  onClick={handleRequestApproveConfirmation}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {isActing
                      ? 'Submitting...'
                      : hasDuplicates && overrideDuplicate
                        ? 'Override & Approve'
                        : 'Approve & Execute'}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>
      ) : (
        run.approval && (
          <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-300">
            <span className="font-semibold text-slate-900 dark:text-white">Decision Recorded:</span>{' '}
            {run.approval.decision} by {run.approval.decided_by} · Email authorized:{' '}
            {run.approval.send_email_authorized ? 'Yes' : 'No'}
            {run.approval.duplicate_override
              ? ` · Duplicate Override${
                  run.approval.matched_work_order_numbers?.length
                    ? ` (matched: ${run.approval.matched_work_order_numbers.join(', ')})`
                    : ''
                }`
              : ''}
            {run.approval.operator_notes ? ` · Notes: "${run.approval.operator_notes}"` : ''}
          </div>
        )
      )}
    </section>
  );
}
