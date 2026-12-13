import { useMemo, useState } from 'react';
import { ClipboardList, Mail, MailX, Search, ExternalLink, AlertTriangle } from 'lucide-react';
import { MAINTENANCE_CATEGORIES, PRIORITY_LEVELS, getDepartmentLabel } from '../types/agent';

const PRIORITY_TONES = {
  EMERGENCY: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800',
  HIGH: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
  MEDIUM: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800',
  LOW: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
};

export function WorkOrdersView({ workOrders = [], runCache = {}, onInspectRun, onRefresh, isLoading }) {
  const [query, setQuery] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [selectedId, setSelectedId] = useState(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return workOrders.filter((wo) => {
      if (priorityFilter !== 'ALL' && wo.priority !== priorityFilter) return false;
      if (categoryFilter !== 'ALL' && wo.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        wo.work_order_number?.toLowerCase().includes(q) ||
        wo.title?.toLowerCase().includes(q) ||
        wo.building?.toLowerCase().includes(q) ||
        wo.room_or_zone?.toLowerCase().includes(q) ||
        wo.assigned_to_name?.toLowerCase().includes(q)
      );
    });
  }, [workOrders, query, priorityFilter, categoryFilter]);

  const selected = filtered.find((wo) => wo.id === selectedId) || filtered[0] || null;
  const linkedRun = selected?.run_id ? runCache[selected.run_id] : null;
  const selectedEmailFailed = selected?.email_status === 'failed';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-white">
            Work-Order Management
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Finalized, human-approved campus work orders persisted via GET /api/v1/work-orders/.
          </p>
        </div>

        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            disabled={isLoading}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            {isLoading ? 'Syncing...' : 'Sync Work Orders'}
          </button>
        )}
      </div>

      {/* Filters */}
      <div className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:grid-cols-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search WO number, building, assignee..."
            aria-label="Search work orders"
            className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pl-9 pr-3 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          />
        </div>

        <select
          aria-label="Filter by priority"
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        >
          <option value="ALL">All Priorities</option>
          {PRIORITY_LEVELS.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by department"
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        >
          <option value="ALL">All Departments</option>
          {MAINTENANCE_CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.department}
            </option>
          ))}
        </select>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900">
          <ClipboardList className="mx-auto h-8 w-8 text-slate-400" aria-hidden="true" />
          <p className="mt-2 text-sm font-medium text-slate-700 dark:text-slate-200">
            No finalized work orders found
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Drafts awaiting approval or rejected complaints are excluded until explicitly approved.
          </p>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          <section className="space-y-2 lg:col-span-6">
            {filtered.map((wo) => {
              const isSelected = selected?.id === wo.id;
              return (
                <button
                  key={wo.id}
                  type="button"
                  onClick={() => setSelectedId(wo.id)}
                  className={`w-full rounded-xl border p-4 text-left transition ${
                    isSelected
                      ? 'border-slate-900 bg-white shadow-sm ring-1 ring-slate-900 dark:border-indigo-500 dark:bg-slate-900 dark:ring-indigo-500'
                      : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-slate-900 dark:text-white">
                        {wo.work_order_number}
                      </span>
                      {wo.email_status === 'failed' && (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                          Email Failed
                        </span>
                      )}
                    </div>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                        PRIORITY_TONES[wo.priority] || PRIORITY_TONES.MEDIUM
                      }`}
                    >
                      {wo.priority}
                    </span>
                  </div>
                  <p className="mt-1.5 text-sm font-medium text-slate-900 dark:text-slate-100">
                    {wo.title}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span>
                      {wo.building} · {wo.room_or_zone}
                    </span>
                    <span>{getDepartmentLabel(wo.category)}</span>
                  </div>
                </button>
              );
            })}
          </section>

          {selected && (
            <section
              aria-label="Selected work order details"
              className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 lg:col-span-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
                <div>
                  <span className="font-mono text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                    {selected.work_order_number}
                  </span>
                  <h3 className="mt-1 text-base font-semibold text-slate-900 dark:text-white">
                    {selected.title}
                  </h3>
                </div>
                {selectedEmailFailed ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-900 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200">
                    <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                    <span>Persisted (Email Failed)</span>
                  </span>
                ) : (
                  <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                    {selected.status || 'OPEN'} · Approved
                  </span>
                )}
              </div>

              <dl className="mt-4 grid gap-3 text-xs sm:grid-cols-2">
                <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/50">
                  <dt className="text-slate-500 dark:text-slate-400">Assigned Department</dt>
                  <dd className="mt-1 font-semibold text-slate-900 dark:text-white">
                    {getDepartmentLabel(selected.category)}
                  </dd>
                </div>
                <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/50">
                  <dt className="text-slate-500 dark:text-slate-400">Assigned Technician</dt>
                  <dd className="mt-1 font-semibold text-slate-900 dark:text-white">
                    {selected.assigned_to_name}
                    {selected.assigned_to_email ? ` (${selected.assigned_to_email})` : ''}
                  </dd>
                </div>
                <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/50">
                  <dt className="text-slate-500 dark:text-slate-400">Location</dt>
                  <dd className="mt-1 font-semibold text-slate-900 dark:text-white">
                    {selected.building} — {selected.room_or_zone}
                  </dd>
                </div>
                <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/50">
                  <dt className="text-slate-500 dark:text-slate-400">SLA &amp; Created</dt>
                  <dd className="mt-1 font-mono text-slate-900 dark:text-white">
                    {selected.sla_target_minutes ? `${selected.sla_target_minutes}m SLA · ` : ''}
                    {new Date(selected.created_at).toLocaleString()}
                  </dd>
                </div>
                <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/50 sm:col-span-2">
                  <dt className="text-slate-500 dark:text-slate-400">Email Notification Status</dt>
                  <dd className="mt-1 flex items-center gap-1.5 font-medium text-slate-900 dark:text-white">
                    {selected.email_status === 'sent' ? (
                      <>
                        <Mail className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                        <span>
                          Dispatched via Resend
                          {selected.provider_message_id ? ` (${selected.provider_message_id})` : ''}
                        </span>
                      </>
                    ) : (
                      <>
                        <MailX className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                        <span>{selected.email_status || 'not_sent'}</span>
                      </>
                    )}
                  </dd>
                </div>
              </dl>

              {selected.safety_notes && (
                <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-800/50">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">Safety Notes:</span>{' '}
                  <span className="text-slate-600 dark:text-slate-300">{selected.safety_notes}</span>
                </div>
              )}

              {Array.isArray(selected.action_items) && selected.action_items.length > 0 && (
                <div className="mt-4">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Action Checklist
                  </h4>
                  <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-slate-600 dark:text-slate-300">
                    {selected.action_items.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}

              {linkedRun?.verification?.checks?.length > 0 && (
                <div className="mt-4 border-t border-slate-100 pt-4 dark:border-slate-800">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Execution Verification History
                  </h4>
                  <ul className="mt-2 space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                    {linkedRun.verification.checks.map((c) => (
                      <li key={c.name}>
                        <code className="font-mono font-semibold text-slate-900 dark:text-white">
                          {c.name}:
                        </code>{' '}
                        {c.detail}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {selected.run_id && (
                <div className="mt-5 flex justify-end">
                  <button
                    type="button"
                    onClick={() => onInspectRun(selected.run_id, 'execution')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500"
                  >
                    <span>
                      {selectedEmailFailed ? 'Inspect & Retry Notification' : 'View Execution History'}
                    </span>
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
