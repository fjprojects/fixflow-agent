import { StateBadge } from './StateBadge';
import { History } from 'lucide-react';

export function RunHistorySidebar({ complaints, activeRunId, onSelectRun }) {
  return (
    <aside className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-slate-500 dark:text-slate-400" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Recent Runs</h2>
        </div>
        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          {complaints.length}
        </span>
      </div>

      {complaints.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
          No complaints submitted yet. Submit a campus issue to start an agent run.
        </p>
      ) : (
        <ul className="space-y-2">
          {complaints.map((item) => {
            const runId = item.latest_run?.id;
            const isSelected = runId && runId === activeRunId;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => runId && onSelectRun(runId)}
                  className={`w-full rounded-lg border p-3 text-left transition ${
                    isSelected
                      ? 'border-slate-900 bg-slate-50 shadow-sm dark:border-indigo-500 dark:bg-slate-800'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="line-clamp-1 text-xs font-semibold text-slate-900 dark:text-white">
                      {item.building}
                    </span>
                    {item.latest_run?.state && <StateBadge state={item.latest_run.state} />}
                  </div>
                  <p className="mt-1 text-[11px] font-medium text-slate-600 dark:text-slate-300">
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
  );
}
