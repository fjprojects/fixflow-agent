import { Check, Clock, AlertTriangle, XCircle, Loader2 } from 'lucide-react';
import { getStageStatuses } from '../types/agent';

const STAGE_STYLES = {
  completed: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  active: 'border-blue-300 bg-blue-50 text-blue-800 ring-2 ring-blue-100',
  paused: 'border-amber-300 bg-amber-50 text-amber-900 ring-2 ring-amber-100',
  rejected: 'border-rose-300 bg-rose-50 text-rose-800',
  failed: 'border-rose-300 bg-rose-50 text-rose-800',
  pending: 'border-slate-200 bg-white text-slate-400',
};

function StageIcon({ status }) {
  if (status === 'completed') return <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />;
  if (status === 'active') return <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600" aria-hidden="true" />;
  if (status === 'paused') return <Clock className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />;
  if (status === 'rejected') return <XCircle className="h-3.5 w-3.5 text-rose-600" aria-hidden="true" />;
  if (status === 'failed') return <AlertTriangle className="h-3.5 w-3.5 text-rose-600" aria-hidden="true" />;
  return <span className="h-2 w-2 rounded-full bg-slate-300" aria-hidden="true" />;
}

export function WorkflowStepper({ run }) {
  const stages = getStageStatuses(run);

  return (
    <section
      aria-label="Agent workflow stages"
      className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
    >
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          Execution Pipeline
        </h2>
        <span className="text-xs text-slate-500">
          8-Stage Verified Operations Flow
        </span>
      </div>
      <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
        {stages.map((stage, idx) => (
          <li
            key={stage.key}
            data-stage-status={stage.status}
            className={`flex flex-col justify-between rounded-lg border px-2.5 py-2 text-xs transition ${
              STAGE_STYLES[stage.status] || STAGE_STYLES.pending
            }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="font-mono text-[10px] opacity-75">0{idx + 1}</span>
              <StageIcon status={stage.status} />
            </div>
            <span className="mt-1.5 font-medium leading-tight">{stage.label}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
