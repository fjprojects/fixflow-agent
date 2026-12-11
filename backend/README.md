# FixFlow Agent — Backend

Django REST Framework backend implementing `docs/API_CONTRACT.md`:
complaint intake → Gemini-assisted planning/tool selection (deterministic
fallback) → recorded read-only tool executions → draft work order →
human approval → work order persistence (+ Resend email only when
explicitly authorized) → DB-verified completion.

## Run locally

```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate   |  macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
copy .env.example .env        # optional; fill in keys/server DB as needed
python manage.py migrate
python manage.py runserver    # http://localhost:8000/api/v1/health/
```

Without `DATABASE_URL` the backend uses local SQLite. Set `DATABASE_URL`
to a Supabase/PostgreSQL URL (`postgres://`/`postgresql://`, optional
`?sslmode=require`) to use Postgres; other schemes are rejected at
startup. Without `GEMINI_API_KEY` the deterministic English/Malayalam
classifier plans the run; without `RESEND_API_KEY` an approved email
dispatch fails honestly (see Verification below) — never faked as sent.

Frontend (separate folder, not modified by the backend work):
with `VITE_USE_MOCK_API=false` the React app talks to this API at
`VITE_API_BASE_URL=http://localhost:8000/api/v1`.

## Test

```bash
python manage.py test fixflow.tests
```

54 tests (2 live-integration tests skip by default). All external
services are mocked in automated tests; no real email is sent and no
real Gemini call is made. Real-credential checks can be enabled
manually (see `fixflow/tests/test_live_integrations.py`): set
`FIXFLOW_RUN_LIVE_INTEGRATION_TESTS=1` plus real keys — the Resend live
test additionally requires `RESEND_TEST_RECIPIENT` and must never run
in CI.

## Agent behaviour

- **Tool selection:** Gemini chooses tools/order from the registry
  allowlist (`lookup_building_zone`, `search_existing_complaints`,
  `check_open_work_orders`, `find_on_call_technician`,
  `estimate_sla_priority`). The backend validates every tool name,
  argument key/value, and enum, then supplies canonical arguments itself
  (building/room/category/priority/real IDs) — Gemini can never invent
  technicians, emails, or database IDs. Required tools the selection
  omits are appended (`extracted.tool_selection` records `gemini`,
  `gemini_plus_required`, or `deterministic_fallback`). Every tool
  result is schema-validated before use.
- **Approval security:** approve/reject/retry-notification endpoints are
  guarded by `APPROVAL_API_TOKEN` (`X-Approval-Token` header). With
  `DJANGO_DEBUG=false` and no token configured they refuse requests
  (403) — they cannot be silently open in production. Local demo open
  access follows DEBUG or `FIXFLOW_ALLOW_OPEN_APPROVAL_ENDPOINTS=true`.
  Run state is re-checked inside the DB transaction after
  `select_for_update`, so concurrent approvals (any idempotency keys)
  produce exactly one work order and one email; losers get 409.
- **Verification:** a run is `COMPLETED` only when every check passes
  (work order re-read from DB, SLA set, email outcome verified). If
  Resend fails after approval, the run is `FAILED` (partial failure:
  `error.code=EMAIL_DISPATCH_FAILED`), the work order is preserved,
  and `POST /agent-runs/{id}/retry-notification/` (or generic
  `POST .../retry/`, which branches to it) resends only the email —
  the work order is never deleted/recreated. A full reset retry refuses
  to run when a work order exists.
- **Idempotency:** `Idempotency-Key` on approve/retry-notification
  replays the stored response snapshot without re-executing.

## Limitations

- Gemini/Resend/Supabase are implemented as real HTTP/DB clients but
  were **not** live-verified in the dev environment (no credentials
  available there); they are covered by mocked unit/API tests plus the
  opt-in live tests above. Do not claim live delivery without keys.
- Planning/tools execute synchronously on complaint creation (and
  retry), so API responses show the post-execution state
  (`AWAITING_APPROVAL`, etc.) rather than lingering in `RECEIVED`;
  the frontend polls and stops at the approval gate as designed.
- Technician roster and zone-code derivation are deterministic backend
  reference data, not seeded admin tables.
- SQLite is the local-dev database (row-lock semantics are a no-op
  there); production concurrency guarantees rely on PostgreSQL
  `select_for_update` via `DATABASE_URL`.

## Layout

- `config/` — project settings/URLs (env-only secrets)
- `fixflow/models.py` — Complaint, AgentRun, ToolExecution, WorkOrder, Approval, EmailDelivery, IdempotencyRecord
- `fixflow/services/clients.py` — Gemini (structured JSON, validated) + Resend clients with timeouts/retries
- `fixflow/services/roster.py` — technician/SLA roster + English/Malayalam rule classifier
- `fixflow/services/tools.py` — tool registry (building zone, complaint search, duplicate check, technician lookup)
- `fixflow/services/orchestrator.py` — state machine, tool selection/execution, drafting, approval execution, verification, notification retry
- `fixflow/views.py` / `serializers.py` / `urls.py` — contract endpoints under `/api/v1/`
