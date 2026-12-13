import { useMemo, useState } from 'react';
import { History, Search, CopyCheck, ExternalLink } from 'lucide-react';
import { AGENT_STATES, MAINTENANCE_CATEGORIES, getDepartmentLabel } from '../types/agent';
import { StateBadge } from './StateBadge';

export function ComplaintHistoryView({ complaints = [], runCache = {}, onInspectRun }) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [departmentFilter, setDepartmentFilter] = useState('ALL');
  const [selectedComplaintId, setSelectedComplaintId] = useState(null);

  const enriched = useMemo(() => {
    return complaints.map((item) => {
      const runId = item.latest_run?.id;
      const cachedRun = runId ? runCache[runId] : null;
      const category =
        cachedRun?.draft_work_order?.category || cachedRun?.complaint?.category_hint || null;
      const dupTool = cachedRun?.tool_executions?.find(
        (t) =>
          t.tool_name?.includes('open_work_orders') ||
          t.tool_name?.includes('duplicate') ||
          t.tool_name?.includes('existing')
      );
      return {
        ...item,
        cachedRun,
        category,
        duplicateInfo: dupTool?.output ?? null,
      };
    });
  }, [complaints, runCache]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enriched.filter((item) => {
      if (statusFilter !== 'ALL' && item.latest_run?.state !== statusFilter) return false;
      if (departmentFilter !== 'ALL' && item.category !== departmentFilter) return false;
      if (!q) return true;
      return (
        item.building?.toLowerCase().includes(q) ||
        item.room_or_zone?.toLowerCase().includes(q) ||
        item.description?.toLowerCase().includes(q)
      );
    });
  }, [enriched, search, statusFilter, departmentFilter]);

  const selected = filtered.find((c) => c.id === selectedComplaintId) || filtered[0] || null;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-white">
          Complaint History &amp; Duplicate Inspection
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Search past complaints (English &amp; Malayalam), filter by execution state or department, and inspect duplicate tool checks.
        </p>
      </div>

      {/* Search & Filters */}
      <div className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:grid-cols-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search building, room, or issue..."
            aria-label="Search complaint history"
            className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pl-9 pr-3 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          />
        </div>

        <select
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        >
          <option value="ALL">All Statuses</option>
          {Object.values(AGENT_STATES).map((state) => (
            <option key={state} value={state}>
              {state}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by department category"
          value={departmentFilter}
          onChange={(e) => setDepartmentFilter(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        >
          <option value="ALL">All Departments</option>
          {MAINTENANCE_CATEGORIES.map((cat) => (
            <option key={cat.value} value={cat.value}>
              {cat.department}
            </option>
          ))}
        </select>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900">
          <History className="mx-auto h-8 w-8 text-slate-400" aria-hidden="true" />
          <p className="mt-2 text-sm font-medium text-slate-700 dark:text-slate-200">
            No matching complaints found
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Try clearing filters or submit a new complaint. Department filters apply to inspected runs.
          </p>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-2 lg:col-span-6">
            {filtered.map((item) => {
              const isSelected = selected?.id === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedComplaintId(item.id)}
                  className={`w-full rounded-xl border p-4 text-left transition ${
                    isSelected
                      ? 'border-slate-900 bg-white shadow-sm ring-1 ring-slate-900 dark:border-indigo-500 dark:bg-slate-900 dark:ring-indigo-500'
                      : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900 dark:text-white">
                      {item.building} — {item.room_or_zone}
                    </span>
                    {item.latest_run?.state && <StateBadge state={item.latest_run.state} />}
                  </div>
                  <p className="mt-1.5 line-clamp-2 text-xs text-slate-600 dark:text-slate-300">
                    {item.description}
                  </p>
                  <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
                    <span>
                      {item.category ? getDepartmentLabel(item.category) : 'Inspect run for department'}
                    </span>
                    <span>{new Date(item.created_at).toLocaleString()}</span>
                  </div>
                </button>
              );
            })}
          </div>

          {selected && (
            <section
              aria-label="Complaint details and duplicate check"
              className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 lg:col-span-6"
            >
              <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                    {selected.building} — {selected.room_or_zone}
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Submitted {new Date(selected.created_at).toLocaleString()}
                  </p>
                </div>
                {selected.latest_run?.state && <StateBadge state={selected.latest_run.state} />}
              </div>

              <p className="mt-3 rounded-lg bg-slate-50 p-3 text-xs text-slate-700 dark:bg-slate-800/60 dark:text-slate-200">
                {selected.description}
              </p>

              {/* Duplicate matches inspection */}
              <div className="mt-4 rounded-lg border border-slate-200 p-4 dark:border-slate-800">
                <div className="flex items-center gap-2">
                  <CopyCheck className="h-4 w-4 text-slate-600 dark:text-slate-300" aria-hidden="true" />
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                    Duplicate Check Evidence
                  </h4>
                </div>
                {selected.duplicateInfo ? (
                  <pre className="mt-2 overflow-x-auto rounded bg-slate-50 p-2.5 font-mono text-[11px] text-slate-700 dark:bg-slate-950 dark:text-slate-300">
                    {JSON.stringify(selected.duplicateInfo, null, 2)}
                  </pre>
                ) : (
                  <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                    Click &ldquo;Inspect Historical Run&rdquo; to load the full agent execution trace and duplicate lookup output from the API.
                  </p>
                )}
              </div>

              {selected.latest_run?.id && (
                <div className="mt-4 flex justify-end">
                  <button
                    type="button"
                    onClick={() => onInspectRun(selected.latest_run.id, 'execution')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500"
                  >
                    <span>Inspect Historical Run</span>
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
