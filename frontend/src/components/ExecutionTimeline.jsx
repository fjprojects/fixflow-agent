import { CheckCircle2, Clock, AlertTriangle, XCircle, Loader2, Circle } from 'lucide-react';
import { getExecutionTimelineSteps } from '../types/agent';

const STEP_STYLES = {
  completed:
    'border-emerald-200 bg-emerald-50/70 text-emerald-950 dark:border-emerald-800/80 dark:bg-emerald-950/40 dark:text-emerald-100',
  running:
    'border-blue-300 bg-blue-50 text-blue-950 ring-2 ring-blue-100 dark:border-blue-700 dark:bg-blue-950/60 dark:text-blue-100 dark:ring-blue-900/50',
  paused:
    'border-amber-300 bg-amber-50 text-amber-950 ring-2 ring-amber-100 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-100 dark:ring-amber-900/50',
  rejected:
    'border-rose-300 bg-rose-50 text-rose-950 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-100',
  failed:
    'border-rose-300 bg-rose-50 text-rose-950 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-100',
  pending:
    'border-slate-200 bg-slate-50/50 text-slate-500 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400',
};

function TimelineIcon({ status }) {
  if (status === 'completed') return <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />;
  if (status === 'running') return <Loader2 className="h-4 w-4 shrink-0 animate-spin text-blue-600 dark:text-blue-400" aria-hidden="true" />;
  if (status === 'paused') return <Clock className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />;
  if (status === 'rejected') return <XCircle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden="true" />;
  if (status === 'failed') return <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden="true" />;
  return <Circle className="h-4 w-4 shrink-0 text-slate-300 dark:text-slate-600" aria-hidden="true" />;
}

export function ExecutionTimeline({ run }) {
  const steps = getExecutionTimelineSteps(run);

  return (
    <section
      aria-label="9-step AI agent execution timeline"
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Autonomous Agent Execution Timeline
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Steps transition strictly from recorded backend state and verified tool results.
          </p>
        </div>
        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-mono text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          {steps.filter((s) => s.status === 'completed').length} / {steps.length} completed
        </span>
      </div>

      <ol className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        {steps.map((item) => (
          <li
            key={item.key}
            data-timeline-status={item.status}
            className={`flex items-start gap-3 rounded-lg border p-3 transition ${
              STEP_STYLES[item.status] || STEP_STYLES.pending
            }`}
          >
            <div className="mt-0.5">
              <TimelineIcon status={item.status} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold">
                  {item.step}. {item.title}
                </span>
                <span className="rounded bg-white/80 px-1.5 py-0.5 font-mono text-[10px] uppercase text-slate-600 dark:bg-slate-950/60 dark:text-slate-300">
                  {item.status}
                </span>
              </div>
              <p className="mt-1 text-[11px] opacity-85 line-clamp-2">{item.detail}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
