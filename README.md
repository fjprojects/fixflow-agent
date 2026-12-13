# FixFlow Agent

**FixFlow Agent** is an AI-powered autonomous campus maintenance operations system built for **Edvinci AI Hackathon 2026 (PS-04 — Open Innovation)**. It turns unstructured facility complaints (in English or Malayalam) into verified, human-approved maintenance work orders with full execution traceability.

> **Live production app:** [FixFlow Agent](https://fixflow-agent-frontend.vercel.app)  
> **Backend health endpoint:** [Django API health](https://fixflow-agent-api.vercel.app/api/v1/health/)  
> The live app currently uses a provisioned operator account and Supabase PostgreSQL. Gemini was live-verified in production on 13 December 2026: the Wi-Fi complaint run was accepted by Gemini and classified as `IT_NETWORK`. Resend configuration is present, but the shared test sender is not verified for campus-wide delivery. Self-service reporter registration is not part of the production deployment.

---

## What FixFlow Does

Campus maintenance teams receive unstructured incident reports across email, chat, and paper forms—often lacking exact priority, zone shutoff context, duplicate checks, or trade assignment. FixFlow Agent automates the triage, lookup, and drafting pipeline while enforcing a **mandatory human-in-the-loop approval gate** before persisting a work order or sending any external email via Resend.

Key capabilities:
- **Bilingual Complaint Intake**: Accepts English and Malayalam (`മലയാളം`) maintenance descriptions with building, room/zone, category, and urgency hints.
- **Autonomous Triage & Tool Execution**: Generates a structured plan, runs read-only diagnostic lookups (building zone, existing complaints, open work orders, on-call technician roster, SLA target), and synthesizes a draft work order + email preview.
- **Human-in-the-Loop Approval Gate (`AWAITING_APPROVAL`)**: Pauses hard until an operator reviews, optionally overrides priority/assignee/safety notes, explicitly chooses whether to authorize Resend email dispatch (`send_email: true | false`, unchecked by default), and confirms execution or rejects with a reason.
- **Post-Execution Verification & Partial-Failure Recovery**: Re-reads the persisted work order from the database, checks SLA assignment and email delivery ID, and—if Resend fails after the work order is saved—surfaces an amber partial-failure state (`EMAIL_DISPATCH_FAILED`) with an idempotent **notification-only retry** that never duplicates the work order.

---

## Intended User & Field Verification Status

- **Intended users**: Campus Facilities Duty Managers, Maintenance Operations Coordinators, and Building Supervisors who triage daily plumbing, electrical, HVAC, structural, IT, safety, and custodial issues.
- **Task demonstrated in production**: Triage a campus Wi-Fi outage reported for Science Block, Computer Lab 2; identify the responsible team; check duplicates; find the technician; prepare and approve a work order.
- **Real-user validation**: A real campus facilities participant has not yet been interviewed or recorded by name/role. The intended user role is not a substitute for a validated participant. Add the participant's first name or role with their consent before claiming field validation.
- **Measured agent timing**: Production logs recorded approximately **8.3 seconds** from complaint receipt to the agent reaching `AWAITING_APPROVAL` for the demonstrated Wi-Fi run (13 December 2026, 13:47:50.677–13:47:58.991 UTC). This measures AI planning and read-only tool execution only; it excludes human review, approval, and work-order creation.
- **Manual timing**: Not yet measured with a real campus user performing the same task. No time-saving percentage is claimed. Record the participant's manual start/end time and compare like-for-like stages before making a speed claim.

## Manual Workflow vs. Agent Workflow

### Manual Workflow (Before FixFlow)
1. Coordinator reads an incoming email/message from a faculty member or student (sometimes in Malayalam).
2. Coordinator manually identifies the building zone and looks up whether another ticket is already open for that room.
3. Coordinator checks on-call technician rosters and SLA priority rules across spreadsheets or binders.
4. Coordinator types a work order into a ticketing system, drafts a dispatch email to the technician, CC's the reporter, and manually tracks whether dispatch succeeded.

### FixFlow Agent Workflow
```text
Complaint → Plan → Tool execution → Draft work order → User approval → Execution → Verification → Final result
```
1. **Complaint (`RECEIVED`)**: Complaint is validated and persisted.
2. **Plan (`PLANNING`)**: Gemini (or deterministic fallback classifier) produces a multi-step triage plan.
3. **Tool Execution (`EXECUTING_TOOLS`)**: Backend runs allowlisted read-only tools with server-canonicalized arguments: `lookup_building_zone`, `search_existing_complaints`, `check_open_work_orders`, `find_on_call_technician`, and `estimate_sla_priority`.
4. **Draft Work Order (`DRAFT_READY`)**: Synthesizes work order draft and Resend email preview (`status: not_sent`).
5. **User Approval (`AWAITING_APPROVAL`)**: Execution halts. Operator can edit overrides, optionally enter an in-memory `X-Approval-Token`, explicitly opt in to email dispatch, and confirm **Approve & Execute** or **Reject Draft**.
6. **Execution (`EXECUTING`)**: Under a DB transaction and `Idempotency-Key` guard, creates the `WorkOrder` and dispatches via Resend **only if authorized**.
7. **Verification (`VERIFYING`)**: Verifies DB persistence, SLA recording, and Resend message ID.
8. **Final Result (`COMPLETED` or `FAILED`)**: Displays finalized work order on full pass, or an amber partial-failure banner with **Retry Notification Email Only** (`POST /api/v1/agent-runs/{id}/retry-notification/`) if email dispatch failed.

---

## How AI Is Used

- **Gemini API** is used for complaint classification, execution-plan generation, allowlisted tool selection/ordering, summary title generation, and safety notes/action checklist drafting. Production is configured with `GEMINI_MODEL=gemini-3.5-flash`. On 13 December 2026, a live production run logged `gemini plan accepted`; the persisted run records `plan_source: gemini`, category `IT_NETWORK`, and five tool calls. The backend still has a deterministic English/Malayalam fallback for unavailable or invalid model responses.
- **Strict Safety Guardrails**:
  - Gemini can only select tools from the backend registry allowlist and **cannot supply tool arguments, technician emails, or database IDs** (all arguments and technician assignments are canonicalized server-side).
  - Required diagnostic tools omitted by the model are appended deterministically.
  - Every tool output is schema-validated before drafting.
  - When `GEMINI_API_KEY` is unset, unreachable, or returns invalid JSON, the backend falls back transparently to a deterministic English/Malayalam rule-based classifier.

---

## AI-assisted development disclosure

The project was developed individually during the hackathon. AI coding/review assistants used during development included ChatGPT, Google Antigravity, OpenCode, and Freebuff. The participant reviewed and integrated the generated changes and is responsible for the submitted code.

## Verified Production Walkthrough (13 December 2026)

The following evidence is from the live production run for the Science Block / Computer Lab 2 Wi-Fi outage:

- Gemini successfully returned a structured plan; the backend logged `gemini plan accepted` and the persisted run records `plan_source: gemini`.
- The final classification was `IT_NETWORK`, with a draft work order assigned to Jordan Lee in Campus IT & Networking.
- Five allowlisted backend tools ran and their execution records were stored.
- An earlier incorrect Plumbing recommendation was rejected by the operator before it created a work order.
- The corrected IT_NETWORK draft was approved. Supabase then stored work order **WO-2026-0001** and the agent run reached `COMPLETED`.
- Email was explicitly not authorized and is recorded as `skipped_by_user`.
- This proves work-order creation and tracking, not physical repair completion. The assigned technician still needs to perform and confirm the Wi-Fi repair.

## Architecture & Technology

| Layer | Stack | Location |
| :--- | :--- | :--- |
| **Frontend SPA** | React 18, Vite, Tailwind CSS, Lucide Icons | [`frontend/`](./frontend) |
| **Backend API** | Django, Django REST Framework, `django-cors-headers` | [`backend/`](./backend) |
| **AI Reasoning** | Google Gemini API (structured JSON + deterministic fallback) | `backend/fixflow/services/clients.py` |
| **Database** | Supabase PostgreSQL (production) / SQLite (local dev) | `backend/config/settings.py` |
| **Email Dispatch** | Resend API (post-approval only, with `Idempotency-Key`) | `backend/fixflow/services/clients.py` |

See [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) and [`docs/API_CONTRACT.md`](./docs/API_CONTRACT.md) for state diagrams, component boundaries, and `/api/v1/` endpoint schemas.

---

## Setup Instructions

### Prerequisites
- **Node.js** `>= 20` and **npm** `>= 10`
- **Python** `>= 3.11` (for running the Django backend locally)

### 1. Frontend Setup (`frontend/`)
```bash
cd frontend
npm install
copy .env.example .env    # macOS/Linux: cp .env.example .env
npm run dev               # Runs Vite dev server at http://localhost:5173
```
> **Demo Mode (Frontend Only):** To preview the UI workflow locally without a running Django backend, set `VITE_USE_MOCK_API=true` in `frontend/.env` or click **Enable Demo Mode** in the top navigation bar. Demo Mode is explicitly badged and never writes to PostgreSQL or sends real emails.

### 2. Backend Setup (`backend/`, on integrated or backend branch)
```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate   |   macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
copy .env.example .env    # Optional for local SQLite; fill keys as needed
python manage.py migrate
python manage.py runserver 8000
```
Verify backend health at `http://localhost:8000/api/v1/health/`.

---

## Environment Configuration

**Never commit `.env` files or real credentials.** Use `.env.example` templates only.

### Frontend (`frontend/.env.example`)
| Variable | Default | Description |
| :--- | :--- | :--- |
| `VITE_API_BASE_URL` | `http://localhost:8000/api/v1` | Public URL of the Django REST API. |
| `VITE_USE_MOCK_API` | `false` | Set `true` only for explicit offline UI Demo Mode. |
| `VITE_REQUIRE_LOGIN` | `false` | Set `true` in production to require the Django operator login. The DRF token remains in browser memory only. |

*Security note:* Never place `GEMINI_API_KEY`, `RESEND_API_KEY`, `DATABASE_URL`, or `APPROVAL_API_TOKEN` in `VITE_*` variables. If the backend enforces `X-Approval-Token`, operators enter it at runtime in the UI where it is kept strictly in React memory.

### Backend (`backend/.env.example`)
| Variable | Purpose |
| :--- | :--- |
| `DJANGO_SECRET_KEY` | Django cryptographic secret (must be non-default in production). |
| `DJANGO_DEBUG` | `true` locally; must be `false` in production. |
| `DJANGO_ALLOWED_HOSTS` | Comma-separated hostnames for production. |
| `DATABASE_URL` | Supabase/PostgreSQL connection string (`postgres://...`); falls back to SQLite when empty. |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | Optional Gemini credentials; falls back to deterministic classifier if unset. |
| `RESEND_API_KEY` / `RESEND_FROM_EMAIL` | Optional Resend credentials; email dispatch fails honestly if unset when `send_email=true`. |
| `CORS_ALLOWED_ORIGINS` | Allowed frontend origin(s), e.g., `http://localhost:5173` or deployed Vercel URL. |
| `APPROVAL_API_TOKEN` | Shared token required via `X-Approval-Token` on `approve`, `reject`, and `retry-notification` (mandatory when `DJANGO_DEBUG=false`). |

---

## Testing & Build Commands

### Frontend Tests & Production Build
```bash
cd frontend
npm test        # Runs Vitest + React Testing Library suite (isolated mocked API / Demo Mode)
npm run build   # Builds production bundle into frontend/dist/
```

### Backend Tests (when `backend/` is present)
```bash
cd backend
python manage.py test fixflow.tests
```
*Note:* Automated frontend tests mock `fetch` or run against the local simulation store; automated backend tests mock Gemini and Resend unless `FIXFLOW_RUN_LIVE_INTEGRATION_TESTS=1` is set with real keys.

---

## Deployment Instructions

1. **Database (Supabase)**: Create a Supabase PostgreSQL project, copy the connection string (`postgresql://...`), and run `python manage.py migrate` against it.
2. **Backend (Render / Railway / Fly.io)**:
   - Deploy `backend/` with `DJANGO_DEBUG=false`, a strong `DJANGO_SECRET_KEY`, explicit `DJANGO_ALLOWED_HOSTS`, `DATABASE_URL`, `GEMINI_API_KEY`, `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `APPROVAL_API_TOKEN`, and `CORS_ALLOWED_ORIGINS=<your-frontend-origin>`.
   - Run `python manage.py check --deploy` to verify production settings.
3. **Frontend (Vercel / Netlify)**:
   - Set root directory to `frontend/`, build command `npm run build`, output directory `dist`.
   - Set `VITE_API_BASE_URL=https://<your-backend-domain>/api/v1`, `VITE_USE_MOCK_API=false`, and `VITE_REQUIRE_LOGIN=true`.
   - Backend authentication: set `FIXFLOW_OPERATOR_USERNAME`, `FIXFLOW_OPERATOR_EMAIL`, and `FIXFLOW_OPERATOR_PASSWORD` as encrypted backend environment variables, then run `python manage.py migrate && python manage.py bootstrap_operator` during deployment. The login endpoint issues a DRF token; the frontend keeps it in memory only.
   - When approving or retrying notifications on a `DJANGO_DEBUG=false` backend, enter the `APPROVAL_API_TOKEN` in the UI's in-memory **Operator Approval Token** prompt.

---

## Known Limitations

- **Operator sign-in only**: Production currently uses a provisioned operator account. Self-service student/staff registration is in draft PR #6. Its CI backend and frontend suites pass, but the feature is not deployed. Do not advertise public sign-up until it is reviewed/merged and a verified Resend sender domain is configured.
- **External integrations**: Supabase PostgreSQL is connected. Gemini has been live-verified for the production Wi-Fi run described above. Resend variables are present, but the sender is `onboarding@resend.dev`; campus-wide email delivery and reporter verification emails have not been verified with an owned, DNS-verified sending domain.
- **Supabase RLS hardening**: Row Level Security is disabled on 18 public tables. A read-only privilege check found that the `anon` and `authenticated` roles currently have no `SELECT`, `INSERT`, `UPDATE`, or `DELETE` table privileges on the checked FixFlow tables; nevertheless, enable appropriately designed RLS policies before exposing the Supabase Data API or adding direct client access. Django's tables are owned by `postgres`; verify the production `DATABASE_URL` role before enabling RLS so backend access is not disrupted.
- **Unauthenticated Read/Intake Endpoints in Default Config**: `GET /complaints/`, `GET /agent-runs/{id}/`, `GET /work-orders/`, and `POST /complaints/` do not require user accounts by default; only mutating approval/retry endpoints enforce `X-Approval-Token` when `APPROVAL_API_TOKEN` is set or `DJANGO_DEBUG=false`.
- **Duplicate Prevention**: Duplicate approvals are blocked with HTTP 409 unless an operator provides an audited, explicit override reason.
- **Synchronous Intake Latency**: `POST /api/v1/complaints/` runs planning and tool lookups synchronously before returning; the frontend configures a 45-second timeout to accommodate Gemini calls and retries.
