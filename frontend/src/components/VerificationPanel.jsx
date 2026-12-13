import { CheckCircle2, XCircle, Shield } from 'lucide-react';

export function VerificationPanel({ verification }) {
  const checks = verification?.checks || [];

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Shield className="h-4 w-4 text-slate-600 dark:text-slate-300" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Post-Execution Verification</h3>
        </div>
        <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] uppercase text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          {verification?.status || 'pending'}
        </span>
      </div>

      {checks.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-200 p-4 text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
          Verification checks execute only after work order approval and execution.
        </p>
      ) : (
        <ul className="space-y-2">
          {checks.map((check) => (
            <li
              key={check.name}
              className="flex items-start gap-2.5 rounded-lg border border-slate-100 bg-slate-50/70 p-3 text-xs dark:border-slate-800 dark:bg-slate-800/50"
            >
              {check.passed ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              ) : (
                <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden="true" />
              )}
              <div>
                <code className="font-mono font-semibold text-slate-900 dark:text-white">{check.name}</code>
                <p className="mt-0.5 text-slate-600 dark:text-slate-300">{check.detail}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
