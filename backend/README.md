# FixFlow Agent — Backend

Django REST Framework backend implementing `docs/API_CONTRACT.md`:
complaint intake → Gemini-assisted planning (deterministic fallback) →
recorded read-only tool executions → draft work order → human approval →
work order persistence (+ Resend email only when explicitly authorized) →
DB-verified completion.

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
to a Supabase/PostgreSQL URL to use Postgres. Without `GEMINI_API_KEY`
the deterministic English/Malayalam classifier plans the run; without
`RESEND_API_KEY` an approved email dispatch is reported as `failed`
(never faked as sent).

Frontend (separate folder, not modified by the backend work):
with `VITE_USE_MOCK_API=false` the React app talks to this API at
`VITE_API_BASE_URL=http://localhost:8000/api/v1`.

## Test

```bash
python manage.py test fixflow.tests
```

All external services are mocked in tests; no real email is sent and no
real Gemini call is made.

## Layout

- `config/` — project settings/URLs (env-only secrets)
- `fixflow/models.py` — Complaint, AgentRun, ToolExecution, WorkOrder, Approval, EmailDelivery, IdempotencyRecord
- `fixflow/services/clients.py` — Gemini (structured JSON, validated) + Resend clients with timeouts/retries
- `fixflow/services/roster.py` — technician/SLA roster + English/Malayalam rule classifier
- `fixflow/services/tools.py` — tool registry (building zone, complaint search, duplicate check, technician lookup)
- `fixflow/services/orchestrator.py` — state machine, drafting, approval execution, verification
- `fixflow/views.py` / `serializers.py` / `urls.py` — contract endpoints under `/api/v1/`
