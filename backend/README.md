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

**Secure defaults:** `DJANGO_DEBUG` defaults to **false**. With DEBUG
off the server refuses to start without a real `DJANGO_SECRET_KEY`,
requires explicit `DJANGO_ALLOWED_HOSTS`, enables HTTPS/hardening flags,
requires authentication on complaint/run/work-order endpoints
(`FIXFLOW_REQUIRE_AUTH`, on by default outside DEBUG), and refuses
approval actions unless `APPROVAL_API_TOKEN` is set. Copying
`.env.example` (DEBUG=true) is the local-demo configuration only.

### Authentication & authorization

- Create users with `python manage.py createsuperuser` (staff users are
  operators who see everything; regular users are reporters).
- Issue tokens with `python manage.py drf_create_token <username>` and
  send `Authorization: Token <key>` (session auth also works, with CSRF).
- Students/staff can create reporter accounts with `POST /api/v1/auth/register/`;
  the account remains inactive until a one-time email code is verified via
  `POST /api/v1/auth/verify-email/`. Codes are hashed in PostgreSQL, expire
  after 10 minutes, and are rate-limited. `POST /api/v1/auth/resend-verification/`
  can issue a replacement code without disclosing whether an email is registered.
- Self-registration always creates a normal reporter (`is_staff=false`,
  `is_superuser=false`). Only a staff operator can approve/reject work orders
  or retry their notifications. Operator accounts are provisioned separately
  with `bootstrap_operator`; they cannot be created through public signup.
- Reporter passwords are validated and stored using Django's password hasher;
  they are never stored as plaintext. Reporter accounts and complaints are
  stored in the same PostgreSQL database.
- Regular users only see their own complaints/runs/work orders
  (object-level scoping by `reporter_email == user.email`), and
  authenticated creation must use their own email as `reporter_email`.
- Approval actions additionally require `X-Approval-Token:
  <APPROVAL_API_TOKEN>` whenever that env var is set (mandatory in
  production). **Frontend login:** the production client signs in through `/auth/token/`
  and keeps the returned DRF token in browser memory only. Registration
  requires `RESEND_API_KEY` and a verified `RESEND_FROM_EMAIL` sender.

### Deployment operator bootstrap

For Vercel deployments, set `FIXFLOW_OPERATOR_USERNAME`, `FIXFLOW_OPERATOR_EMAIL`, and `FIXFLOW_OPERATOR_PASSWORD` as encrypted environment variables. Run `python manage.py migrate && python manage.py bootstrap_operator` as the build command. The command creates or rotates one staff/superuser account from those secrets; it never prints the password. Use `VITE_REQUIRE_LOGIN=true` in the production frontend. The frontend token is held in memory and is cleared on refresh/sign-out.

## Abuse controls

- Recipients are restricted to `EMAIL_ALLOWED_DOMAINS` (default
  `campus.edu`); changing the roster assignee needs an operator reason.
- Intake and approval actions are rate-limited per user/IP
  (`FIXFLOW_INTAKE_RATE` / `FIXFLOW_APPROVAL_RATE`, default 100/hour).
- Authentication, registration and email verification are throttled via
  `FIXFLOW_AUTH_RATE`, `FIXFLOW_REGISTER_RATE`, and `FIXFLOW_VERIFY_EMAIL_RATE`.
- Approving a work order that duplicates an existing incident
  (same building + room + category, counted once per distinct prior
  complaint) is **rejected with 409 `DUPLICATE_WORK_ORDER`** — details
  name the matched work order(s) — unless the operator supplies an
  explicit explanation in `operator_notes`, which is recorded in the
  Approval audit row (`duplicate_override` on the run's approval
  record). The check runs inside the approval transaction under a
  per-location lock (PostgreSQL advisory lock; the run-row lock
  elsewhere), so concurrent duplicates cannot bypass it. The draft in
  the agent-run response carries `duplicate_matches`,
  `duplicate_complaint_ids`, and identified `duplicate_work_orders`
  (id, number, status, location).

Frontend (separate folder, not modified by the backend work):
with `VITE_USE_MOCK_API=false` the React app talks to this API at
`VITE_API_BASE_URL=http://localhost:8000/api/v1`.

## Test

```bash
python manage.py test fixflow.tests
```

72 tests (2 live-integration tests and 1 PostgreSQL-only concurrency
test skip by default). All external services are mocked in automated
tests; no real email is sent and no real Gemini call is made.
Real-credential checks can be enabled manually (see
`fixflow/tests/test_live_integrations.py`): set
`FIXFLOW_RUN_LIVE_INTEGRATION_TESTS=1` plus real keys — the Resend live
test additionally requires `RESEND_TEST_RECIPIENT` and must never run
in CI. The simultaneous-approval race test enables itself only when
`DATABASE_URL` points at PostgreSQL (SQLite has no row locks).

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
  `select_for_update` via `DATABASE_URL` (the simultaneous-start race
  test is gated to PostgreSQL and skips on SQLite).
- The frontend does not yet send `Authorization` / `X-Approval-Token`
  headers (SEC-20 client gap): with production settings the API
  correctly refuses unauthenticated calls, so a public deployment via
  the current frontend requires the demo configuration or that client
  change. Never deploy the demo configuration publicly.
- Production checklist: `DJANGO_DEBUG=false`, real `DJANGO_SECRET_KEY`,
  explicit `DJANGO_ALLOWED_HOSTS`, `APPROVAL_API_TOKEN` set,
  `DATABASE_URL` (Postgres), `CORS_ALLOWED_ORIGINS` for the deployed
  frontend origin, TLS termination in front (redirects/HSTS on). Verify
  with `python manage.py check --deploy`.

## Layout

- `config/` — project settings/URLs (env-only secrets)
- `fixflow/models.py` — Complaint, AgentRun, ToolExecution, WorkOrder, Approval, EmailDelivery, IdempotencyRecord
- `fixflow/services/clients.py` — Gemini (structured JSON, validated) + Resend clients with timeouts/retries
- `fixflow/services/roster.py` — technician/SLA roster + English/Malayalam rule classifier
- `fixflow/services/tools.py` — tool registry (building zone, complaint search, duplicate check, technician lookup)
- `fixflow/services/orchestrator.py` — state machine, tool selection/execution, drafting, approval execution, verification, notification retry
- `fixflow/views.py` / `serializers.py` / `urls.py` — contract endpoints under `/api/v1/`
