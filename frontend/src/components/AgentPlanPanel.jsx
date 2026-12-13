import { CheckCircle2, Circle, Loader2, ListChecks, XCircle } from 'lucide-react';

function StepStatusIcon({ status }) {
  if (status === 'completed') return <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />;
  if (status === 'running') return <Loader2 className="h-4 w-4 shrink-0 animate-spin text-blue-600 dark:text-blue-400" aria-hidden="true" />;
  if (status === 'failed') return <XCircle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden="true" />;
  return <Circle className="h-4 w-4 shrink-0 text-slate-300 dark:text-slate-600" aria-hidden="true" />;
}

export function AgentPlanPanel({ plan = [] }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <ListChecks className="h-4 w-4 text-slate-600 dark:text-slate-300" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Agent Execution Plan</h3>
        </div>
        <span className="text-xs text-slate-500 dark:text-slate-400">
          {plan.length > 0 ? `${plan.length} steps` : 'Awaiting Gemini plan'}
        </span>
      </div>

      {plan.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-200 p-4 text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
          Plan steps will appear once Gemini completes initial triage.
        </p>
      ) : (
        <ol className="space-y-2.5">
          {plan.map((step) => (
            <li
              key={step.step_number}
              className="flex items-start gap-3 rounded-lg border border-slate-100 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-800/50"
            >
              <div className="mt-0.5">
                <StepStatusIcon status={step.status} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white">
                    Step {step.step_number}: {step.title}
                  </p>
                  <span className="rounded border border-slate-200 bg-white px-2 py-0.5 font-mono text-[10px] uppercase text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                    {step.status}
                  </span>
                </div>
                {step.rationale && (
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{step.rationale}</p>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
