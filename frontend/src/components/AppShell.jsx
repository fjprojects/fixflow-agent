import { Wrench, Radio, FlaskConical, PlusCircle } from 'lucide-react';

export function AppShell({
  healthStatus,
  useSimulation,
  onToggleSimulation,
  onNewComplaint,
  children,
}) {
  const isApiOk = healthStatus?.status === 'ok';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-white shadow-sm">
              <Wrench className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-semibold tracking-tight text-slate-900">
                  FixFlow Agent
                </h1>
                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                  Campus Ops
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Autonomous campus maintenance triage with human-in-the-loop approval
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
                useSimulation
                  ? 'border-amber-300 bg-amber-50 text-amber-800'
                  : isApiOk
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                    : 'border-rose-200 bg-rose-50 text-rose-700'
              }`}
            >
              {useSimulation ? (
                <>
                  <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Local Simulation Mode</span>
                </>
              ) : (
                <>
                  <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{isApiOk ? 'DRF Backend Connected' : 'Backend Offline'}</span>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={onToggleSimulation}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100"
            >
              {useSimulation ? 'Switch to Live API' : 'Use Local Simulation'}
            </button>

            <button
              type="button"
              onClick={onNewComplaint}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white shadow-sm transition hover:bg-slate-800"
            >
              <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" />
              <span>New Complaint</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">{children}</main>
    </div>
  );
}
