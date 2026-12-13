import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ClipboardList,
  Clock,
  Inbox,
  RefreshCw,
  ShieldAlert,
  ArrowRight,
} from 'lucide-react';
import { AGENT_STATES, getDepartmentLabel } from '../types/agent';
import { StateBadge } from './StateBadge';

export function DashboardView({
  complaints = [],
  complaintsTotalCount,
  workOrders = [],
  runCache = {},
  healthStatus,
  isLoading,
  apiError,
  apiErrorInfo,
  onRefresh,
  onInspectRun,
  onNavigate,
}) {
  const totalComplaints =
    typeof complaintsTotalCount === 'number' && complaintsTotalCount > complaints.length
      ? complaintsTotalCount
      : complaints.length;

  const pendingComplaints = complaints.filter((c) => {
    const s = c.latest_run?.state;
    return s && ![AGENT_STATES.COMPLETED, AGENT_STATES.REJECTED, AGENT_STATES.FAILED].includes(s);
  }).length;
  const outstandingApprovals = complaints.filter(
    (c) => c.latest_run?.state === AGENT_STATES.AWAITING_APPROVAL
  );
  const activeWorkOrdersCount = workOrders.length;
  const completedTasksCount = complaints.filter(
    (c) => c.latest_run?.state === AGENT_STATES.COMPLETED
  ).length;

  // Department activity derived strictly from finalized work orders + inspected run details
  const deptCounts = new Map();
  for (const wo of workOrders) {
    const label = getDepartmentLabel(wo.category);
    const entry = deptCounts.get(label) || { department: label, workOrders: 0, complaints: 0 };
    entry.workOrders += 1;
    deptCounts.set(label, entry);
  }
  for (const c of complaints) {
    const cached = c.latest_run?.id ? runCache[c.latest_run.id] : null;
    const category = cached?.draft_work_order?.category || cached?.complaint?.category_hint;
    if (category) {
      const label = getDepartmentLabel(category);
      const entry = deptCounts.get(label) || { department: label, workOrders: 0, complaints: 0 };
      entry.complaints += 1;
      deptCounts.set(label, entry);
    }
  }
  const departmentActivity = Array.from(deptCounts.values());

  const kpis = [
    {
      label: 'Total Complaints',
      value: totalComplaints,
      icon: Inbox,
      tone: 'text-slate-700 bg-slate-100 dark:bg-slate-800 dark:text-slate-200',
    },
    {
      label: 'Pending Complaints',
      value: pendingComplaints,
      icon: Clock,
      tone: 'text-amber-700 bg-amber-50 dark:bg-amber-950/60 dark:text-amber-300',
    },
    {
      label: 'Active Work Orders',
      value: activeWorkOrdersCount,
      icon: ClipboardList,
      tone: 'text-blue-700 bg-blue-50 dark:bg-blue-950/60 dark:text-blue-300',
    },
    {
      label: 'Completed Tasks',
      value: completedTasksCount,
      icon: CheckCircle2,
      tone: 'text-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 dark:text-emerald-300',
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-white">
            Campus Operations Dashboard
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Live overview of campus maintenance intake, autonomous agent runs, and human approvals.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onRefresh}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{isLoading ? 'Refreshing...' : 'Refresh Data'}</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('new-complaint')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500"
          >
            <span>Submit Complaint</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {apiError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-200"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden="true" />
            <span>
              <strong>
                {apiErrorInfo?.status ? `Backend Error (HTTP ${apiErrorInfo.status}):` : 'Backend Error:'}
              </strong>{' '}
              {apiError}
            </span>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            className="rounded-md border border-rose-300 bg-white px-2.5 py-1 font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-700 dark:bg-slate-900 dark:text-rose-200"
          >
            Retry Connection
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <section aria-label="Operations metrics" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div
              key={kpi.label}
              className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {kpi.label}
                </span>
                <span className={`rounded-lg p-2 ${kpi.tone}`}>
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
              <p className="mt-3 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                {kpi.value}
              </p>
            </div>
          );
        })}
      </section>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Recent Agent Executions */}
        <section
          aria-label="Recent agent executions"
          className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 lg:col-span-7"
        >
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Recent Agent Executions
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('history')}
              className="text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
            >
              View all complaints
            </button>
          </div>

          {complaints.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-200 p-8 text-center dark:border-slate-700">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                No agent executions recorded yet
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {healthStatus?.status === 'offline'
                  ? 'Backend API is offline. Start the Django server or enable Demo Mode to run an execution.'
                  : 'Submit a campus maintenance complaint to watch FixFlow plan, run tools, and draft a work order.'}
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {complaints.slice(0, 6).map((item) => (
                <li key={item.id} className="py-3 first:pt-0 last:pb-0">
                  <button
                    type="button"
                    onClick={() => item.latest_run?.id && onInspectRun(item.latest_run.id)}
                    className="flex w-full items-start justify-between gap-3 rounded-lg p-2 text-left transition hover:bg-slate-50 dark:hover:bg-slate-800/70"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 dark:text-white">
                        {item.building} — {item.room_or_zone}
                      </p>
                      <p className="mt-0.5 line-clamp-1 text-xs text-slate-500 dark:text-slate-400">
                        {item.description}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      {item.latest_run?.state && <StateBadge state={item.latest_run.state} />}
                      {item.latest_run?.priority && (
                        <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                          {item.latest_run.priority}
                        </span>
                      )}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Right Column: Outstanding Approvals + Department Activity */}
        <div className="space-y-6 lg:col-span-5">
          <section
            aria-label="Outstanding approvals"
            className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-amber-600" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Outstanding Approvals
                </h3>
              </div>
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-200">
                {outstandingApprovals.length}
              </span>
            </div>

            {outstandingApprovals.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-200 p-4 text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
                No drafts awaiting human approval right now.
              </p>
            ) : (
              <ul className="space-y-2">
                {outstandingApprovals.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => item.latest_run?.id && onInspectRun(item.latest_run.id, 'approvals')}
                      className="flex w-full items-center justify-between rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-left text-xs transition hover:bg-amber-100/70 dark:border-amber-800 dark:bg-amber-950/40 dark:hover:bg-amber-950/70"
                    >
                      <div className="min-w-0 pr-2">
                        <p className="font-semibold text-slate-900 dark:text-white">
                          {item.building} ({item.room_or_zone})
                        </p>
                        <p className="mt-0.5 line-clamp-1 text-slate-600 dark:text-slate-300">
                          {item.description}
                        </p>
                      </div>
                      <span className="shrink-0 rounded bg-amber-600 px-2 py-1 font-medium text-white">
                        Review
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section
            aria-label="Department activity"
            className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="mb-3 flex items-center gap-2">
              <Building2 className="h-4 w-4 text-slate-500" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Department Activity
              </h3>
            </div>

            {departmentActivity.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-200 p-4 text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
                Department breakdown populates from finalized work orders and inspected agent runs.
              </p>
            ) : (
              <ul className="space-y-2">
                {departmentActivity.map((dept) => (
                  <li
                    key={dept.department}
                    className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-800/50"
                  >
                    <span className="font-medium text-slate-800 dark:text-slate-200">
                      {dept.department}
                    </span>
                    <span className="font-mono text-slate-500 dark:text-slate-400">
                      {dept.workOrders} WO · {dept.complaints} inspected
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
