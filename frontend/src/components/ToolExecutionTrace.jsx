import { Terminal, CheckCircle2, XCircle, Clock } from 'lucide-react';

export function ToolExecutionTrace({ toolExecutions = [] }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Terminal className="h-4 w-4 text-slate-600" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-slate-900">Tool Execution Trace</h3>
        </div>
        <span className="text-xs text-slate-500">
          {toolExecutions.length} recorded {toolExecutions.length === 1 ? 'call' : 'calls'}
        </span>
      </div>

      {toolExecutions.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-200 p-4 text-xs text-slate-500">
          No tool calls recorded yet. Only verified backend tool executions appear here.
        </p>
      ) : (
        <ul className="space-y-3">
          {toolExecutions.map((tool) => (
            <li
              key={tool.id}
              className="rounded-lg border border-slate-200 bg-slate-50/50 p-3 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {tool.status === 'completed' ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                  ) : tool.status === 'failed' ? (
                    <XCircle className="h-3.5 w-3.5 text-rose-600" aria-hidden="true" />
                  ) : (
                    <Clock className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
                  )}
                  <code className="font-mono font-semibold text-slate-900">{tool.tool_name}</code>
                </div>
                {typeof tool.duration_ms === 'number' && (
                  <span className="font-mono text-[11px] text-slate-500">{tool.duration_ms} ms</span>
                )}
              </div>

              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <div>
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Arguments
                  </span>
                  <pre className="mt-1 overflow-x-auto rounded bg-white p-2 font-mono text-[11px] text-slate-700 border border-slate-200">
                    {JSON.stringify(tool.arguments || {}, null, 2)}
                  </pre>
                </div>
                <div>
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Output
                  </span>
                  <pre className="mt-1 overflow-x-auto rounded bg-white p-2 font-mono text-[11px] text-slate-700 border border-slate-200">
                    {JSON.stringify(tool.output ?? null, null, 2)}
                  </pre>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
