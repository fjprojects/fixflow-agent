import { KeyRound, Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';

/**
 * Stores the backend X-Approval-Token strictly in React memory.
 * Never persists to localStorage, sessionStorage, or VITE_* env vars.
 */
export function OperatorTokenPrompt({
  approvalToken,
  onChangeApprovalToken,
  label = 'Operator Approval Token (in-memory only)',
}) {
  const [revealed, setRevealed] = useState(false);

  return (
    <div className="rounded-lg border border-slate-200 bg-white/90 p-3 text-xs dark:border-slate-700 dark:bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label
          htmlFor="operator_approval_token"
          className="inline-flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200"
        >
          <KeyRound className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
          <span>{label}</span>
        </label>
        <span className="text-[11px] text-slate-500 dark:text-slate-400">
          Kept in memory only — cleared on page refresh
        </span>
      </div>

      <div className="mt-2 flex items-center gap-2">
        <input
          id="operator_approval_token"
          type={revealed ? 'text' : 'password'}
          autoComplete="off"
          value={approvalToken}
          onChange={(e) => onChangeApprovalToken(e.target.value)}
          placeholder="Enter X-Approval-Token for protected backend..."
          className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        />
        <button
          type="button"
          onClick={() => setRevealed((prev) => !prev)}
          aria-label={revealed ? 'Hide approval token' : 'Show approval token'}
          className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white p-1.5 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
        >
          {revealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
        </button>
        {approvalToken && (
          <button
            type="button"
            onClick={() => onChangeApprovalToken('')}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            Clear
          </button>
        )}
      </div>
    </div>
  );
}
