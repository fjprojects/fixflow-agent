import { useState } from 'react';
import { useAuth } from './AuthGate';
import {
  Wrench,
  Radio,
  FlaskConical,
  PlusCircle,
  LayoutDashboard,
  Cpu,
  ShieldCheck,
  ClipboardList,
  History,
  Activity,
  Sun,
  Moon,
  Menu,
  X,
} from 'lucide-react';

export const NAV_ITEMS = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'new-complaint', label: 'New Complaint', icon: PlusCircle },
  { id: 'execution', label: 'Agent Execution', icon: Cpu },
  { id: 'approvals', label: 'Approvals', icon: ShieldCheck },
  { id: 'work-orders', label: 'Work Orders', icon: ClipboardList },
  { id: 'history', label: 'Complaint History', icon: History },
  { id: 'activity', label: 'Agent Activity', icon: Activity },
];

export function AppShell({
  activeTab = 'execution',
  onSelectTab,
  pendingApprovalCount = 0,
  healthStatus,
  useSimulation,
  onToggleSimulation,
  onNewComplaint,
  theme = 'light',
  onToggleTheme,
  children,
}) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const { user } = useAuth();
  const isOperator = user ? Boolean(user.is_operator) : true;
  const visibleNavItems = isOperator
    ? NAV_ITEMS
    : NAV_ITEMS.filter((item) => ["dashboard", "new-complaint", "execution", "work-orders", "history"].includes(item.id));
  const isApiOk = healthStatus?.status === 'ok';
  const isApiDegraded = healthStatus?.status === 'degraded';

  function handleNavClick(tabId) {
    setMobileMenuOpen(false);
    if (onSelectTab) {
      onSelectTab(tabId);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 transition-colors dark:bg-slate-950 dark:text-slate-100 flex flex-col">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileMenuOpen}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 lg:hidden"
            >
              {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>

            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-white shadow-sm dark:bg-indigo-600">
              <Wrench className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-semibold tracking-tight text-slate-900 dark:text-white">
                  FixFlow Agent
                </h1>
                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  Campus Ops
                </span>
              </div>
              <p className="hidden text-xs text-slate-500 dark:text-slate-400 sm:block">
                Autonomous campus maintenance triage with human-in-the-loop approval
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
                useSimulation
                  ? 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/70 dark:text-amber-200'
                  : isApiOk
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                    : isApiDegraded
                      ? 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/70 dark:text-amber-200'
                      : 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
              }`}
            >
              {useSimulation ? (
                <>
                  <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>DEMO MODE</span>
                </>
              ) : (
                <>
                  <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {isApiOk
                      ? 'DRF Backend Connected'
                      : isApiDegraded
                        ? 'Backend Degraded (503)'
                        : 'Backend Offline'}
                  </span>
                </>
              )}
            </div>

            {!useSimulation && isApiOk && healthStatus?.dependencies && (
              <div className="hidden items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 xl:inline-flex">
                {healthStatus.dependencies.gemini === 'not_configured' && (
                  <span className="rounded border border-slate-200 bg-slate-100 px-2 py-0.5 dark:border-slate-700 dark:bg-slate-800">
                    Gemini: Fallback
                  </span>
                )}
                {healthStatus.dependencies.resend === 'not_configured' && (
                  <span className="rounded border border-slate-200 bg-slate-100 px-2 py-0.5 dark:border-slate-700 dark:bg-slate-800">
                    Resend: Unconfigured
                  </span>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={onToggleSimulation}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              {useSimulation ? 'Switch to Live API' : 'Enable Demo Mode'}
            </button>

            {onToggleTheme && (
              <button
                type="button"
                onClick={onToggleTheme}
                aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
            )}

            <button
              type="button"
              onClick={onNewComplaint}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white shadow-sm transition hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500"
            >
              <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">New Complaint</span>
              <span className="sm:hidden">New</span>
            </button>
          </div>
        </div>

        {/* Desktop primary navigation bar */}
        {onSelectTab && (
          <nav
            aria-label="Primary navigation"
            className="hidden border-t border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-900/70 lg:block"
          >
            <div className="mx-auto flex max-w-7xl items-center gap-1 px-6 py-1.5">
              {visibleNavItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavClick(item.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                      isActive
                        ? 'bg-slate-900 text-white shadow-sm dark:bg-indigo-600 dark:text-white'
                        : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{item.label}</span>
                    {item.id === 'approvals' && pendingApprovalCount > 0 && (
                      <span className="rounded-full bg-amber-500 px-1.5 py-0.2 text-[10px] font-bold text-white">
                        {pendingApprovalCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </nav>
        )}

        {/* Mobile navigation drawer */}
        {onSelectTab && mobileMenuOpen && (
          <nav
            aria-label="Mobile navigation"
            className="border-t border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900 lg:hidden"
          >
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {visibleNavItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => handleNavClick(item.id)}
                      aria-current={isActive ? 'page' : undefined}
                      className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-xs font-medium transition ${
                        isActive
                          ? 'border-slate-900 bg-slate-900 text-white dark:border-indigo-500 dark:bg-indigo-600'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{item.label}</span>
                      </span>
                      {item.id === 'approvals' && pendingApprovalCount > 0 && (
                        <span className="rounded-full bg-amber-500 px-1.5 text-[10px] font-bold text-white">
                          {pendingApprovalCount}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </nav>
        )}
      </header>

      {useSimulation && (
        <div className="border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-center text-xs font-medium text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/60 dark:text-amber-200">
          DEMO MODE ACTIVE — Local client simulation only. No Django database writes or real Resend emails occur.
        </div>
      )}

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">{children}</main>
    </div>
  );
}
