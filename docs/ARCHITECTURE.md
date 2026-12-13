# FixFlow Agent — System Architecture

## 1. Purpose & Core Workflow

**FixFlow Agent** is an AI-powered autonomous campus maintenance operations agent that converts unstructured campus facility complaints into verified, actionable maintenance work orders.

Every maintenance request follows an explicit, auditable 8-stage pipeline:

```text
Complaint → Plan → Tool execution → Draft work order → User approval → Execution → Verification → Final result
```

### Non-Negotiable Safety & Integrity Invariants

1. **Human-in-the-Loop Email Gate**: No real email (via Resend API) or external dispatch may occur without explicit user approval captured in the approval step.
2. **No Invented Completed Actions**: The UI and backend must only render tool runs, work order creations, email dispatches, or verification checks that actually executed and returned recorded evidence. Simulated/offline frontend preview mode must clearly label itself as a local simulation and never present mock outputs as live backend execution.
3. **Zero Secrets in Source Code**: No Gemini, Supabase, or Resend credentials appear in the repository or client bundle. Frontend configuration uses only public `VITE_*` runtime variables (e.g., `VITE_API_BASE_URL`, `VITE_USE_MOCK_API`).
4. **Separation of Concerns**: Frontend code resides exclusively under `frontend/` and communicates strictly via the REST contract in [`docs/API_CONTRACT.md`](./API_CONTRACT.md). Backend files are out of scope for the frontend agent.

---

## 2. High-Level System Architecture

```mermaid
flowchart LR
    U[Campus Staff / Operator] --> FE[React + Vite + Tailwind SPA]
    FE -->|REST JSON / Polling| API[Django REST Framework API]
    API --> ORCH[Agent Orchestrator]
    ORCH -->|Planning & Drafting| GEM[Gemini API]
    ORCH -->|Persistence & Audit Log| DB[(Supabase PostgreSQL)]
    ORCH -->|Post-Approval Dispatch| RES[Resend Email API]
```

### Layer Responsibilities

| Layer | Technology | Responsibilities |
| :--- | :--- | :--- |
| **Frontend SPA** | React, Vite, Tailwind CSS | Complaint intake, live execution timeline, plan & tool trace inspection, draft work order review/editing, explicit approval gate, verification checklist, final outcome summary, and work order history. |
| **Backend API** | Django REST Framework | Request validation, state machine enforcement, idempotent approval handling, audit logging, and orchestrator invocation. |
| **AI Reasoning** | Gemini API | Complaint triage, multi-step plan generation, tool selection, draft work order synthesis, and post-execution verification analysis. |
| **Database** | Supabase PostgreSQL | Durable storage for complaints, agent runs, step events, tool logs, work orders, approvals, and email delivery records. |
| **Email Transport** | Resend API | Sends technician/reporter notifications **only** after explicit user approval during the `EXECUTING` stage. |

---

## 3. Repository Directory Structure

```text
fixflow-agent/
├── docs/
│   ├── ARCHITECTURE.md          # System architecture, states, and component spec
│   └── API_CONTRACT.md          # Complete frontend/backend HTTP & JSON contract
├── frontend/
│   ├── index.html
│   ├── package.json
│   ├── vite.config.js
│   ├── tailwind.config.js
│   ├── postcss.config.js
│   ├── .env.example
│   └── src/
│       ├── main.jsx
│       ├── App.jsx
│       ├── index.css
│       ├── types/               # Domain models & state enums (JSDoc / constants)
│       ├── services/            # API client + mock adapter for isolated UI testing
│       ├── hooks/               # Polling & run lifecycle state hooks
│       ├── components/          # Modular UI components mapped to workflow stages
│       └── __tests__/           # Component & workflow state tests (Vitest + RTL)
└── README.md
```

---

## 4. Agent Execution States & State Machine

An `AgentRun` tracks a single complaint from intake through verified completion. The frontend derives all badges, action permissions, and stage indicators strictly from the backend `state` enum.

### Execution States

| State | Workflow Stage | Description | User Actions Allowed |
| :--- | :--- | :--- | :--- |
| `RECEIVED` | Complaint | Complaint persisted; run queued to begin planning. | View status |
| `PLANNING` | Plan | Gemini generates structured triage and diagnostic steps. | View live progress |
| `EXECUTING_TOOLS` | Tool execution | Agent executes read-only campus tools (asset lookup, SLA policy, technician roster, duplicate check). | View tool inputs/outputs |
| `DRAFT_READY` | Draft work order | Agent has synthesized the draft work order and email preview; transitioning to approval gate. | Inspect draft |
| `AWAITING_APPROVAL` | User approval | **Hard pause.** Execution halts until a human explicitly approves or rejects the draft work order and email dispatch option. | **Approve**, **Edit & Approve**, **Reject / Request Revision** |
| `EXECUTING` | Execution | Approved work order is persisted/assigned and—only if explicitly approved—Resend dispatches notification email(s). | View execution progress |
| `VERIFYING` | Verification | Post-execution checks verify DB record integrity, SLA assignment, and email delivery ID (if email was approved). | View verification checks |
| `COMPLETED` | Final result | All required checks passed; final summary and audit trail available. | View summary, start new complaint |
| `REJECTED` | User approval (halted) | User rejected the draft work order; no side effects or emails executed. | View reason, resubmit/revise complaint |
| `FAILED` | Error (terminal) | Unrecoverable tool, model, or validation error; partial trace preserved without claiming completion. | Inspect error, retry run |

### State Transition Diagram

```mermaid
stateDiagram-v2
    [*] --> RECEIVED
    RECEIVED --> PLANNING
    PLANNING --> EXECUTING_TOOLS
    EXECUTING_TOOLS --> DRAFT_READY
    DRAFT_READY --> AWAITING_APPROVAL
    AWAITING_APPROVAL --> EXECUTING: User Approves
    AWAITING_APPROVAL --> REJECTED: User Rejects
    EXECUTING --> VERIFYING
    VERIFYING --> COMPLETED
    RECEIVED --> FAILED
    PLANNING --> FAILED
    EXECUTING_TOOLS --> FAILED
    EXECUTING --> FAILED
    VERIFYING --> FAILED
```

---

## 5. Human-in-the-Loop Approval Flow

The approval gate is the central safety boundary of FixFlow Agent:

1. **Before `AWAITING_APPROVAL`**:
   - The agent may only run non-destructive inspection tools (e.g., `lookup_building_zone`, `check_recent_tickets`, `lookup_technician_availability`, `estimate_sla_priority`).
   - No work order is finalized and **zero emails** are sent.
2. **At `AWAITING_APPROVAL`**:
   - The UI presents the **Draft Work Order** (title, building/room, category, priority, assigned trade/technician, estimated SLA, action checklist) alongside the **Pending Email Preview** (recipient, subject, body preview).
   - The operator may:
     - Review and optionally adjust editable draft fields (priority, assigned trade/recipient, operator notes).
     - Explicitly choose whether to authorize sending the notification email via Resend (`send_email: boolean`, defaulting to `false` until explicitly checked or confirmed by the operator).
     - Click **Approve & Execute** (sends explicit approval payload with idempotency key) or **Reject Draft** (requires reason; halts cleanly without side effects).
3. **Post-Approval (`EXECUTING` → `VERIFYING` → `COMPLETED`)**:
   - Backend validates `state === 'AWAITING_APPROVAL'`, records approver decision + timestamp, creates the final work order, and dispatches via Resend **only if `send_email === true`**.
   - Verification records concrete evidence (work order ID, Resend message ID or `"skipped_by_user"`, database persistence check) before entering `COMPLETED`.

---

## 6. Required Frontend Components

All UI components map directly to the operational workflow and API contract:

| Component | File Path | Responsibility |
| :--- | :--- | :--- |
| **AppShell & Header** | `frontend/src/components/AppShell.jsx` | Top navigation bar, system health indicator, environment mode badge (`Live API` vs `Local Demo Adapter`), and view switcher (`Operations Console` / `Run History`). |
| **WorkflowStepper** | `frontend/src/components/WorkflowStepper.jsx` | Visual 8-stage progress bar (`Complaint → Plan → Tool execution → Draft work order → User approval → Execution → Verification → Final result`) highlighting active, completed, paused, and failed stages. |
| **ComplaintIntakeForm** | `frontend/src/components/ComplaintIntakeForm.jsx` | Structured intake form (reporter name/email, building, room/zone, category, urgency hint, complaint description, plus quick sample presets) with client validation and submission state. |
| **AgentPlanPanel** | `frontend/src/components/AgentPlanPanel.jsx` | Displays the Gemini-generated execution plan steps with step status (`pending`, `running`, `completed`, `failed`) and rationale. |
| **ToolExecutionTrace** | `frontend/src/components/ToolExecutionTrace.jsx` | Chronological log of tool calls showing tool name, arguments, execution duration, status, and structured output payload without fabricating unrun calls. |
| **ApprovalReviewCard** | `frontend/src/components/ApprovalReviewCard.jsx` | Human-in-the-loop gate at `AWAITING_APPROVAL`: displays draft work order fields (with inline edit support), Resend email preview, explicit email authorization checkbox, Approve & Execute button, and Reject modal/input. |
| **VerificationPanel** | `frontend/src/components/VerificationPanel.jsx` | Displays post-execution verification checks (`work_order_persisted`, `sla_assigned`, `email_dispatch_status`) with exact evidence timestamps and IDs. |
| **FinalResultCard** | `frontend/src/components/FinalResultCard.jsx` | Presents the verified final outcome: work order number, summary, email dispatch outcome (`Sent` with Resend ID or `Not Sent — User Declined`), and option to start a new complaint. |
| **RunHistorySidebar** | `frontend/src/components/RunHistorySidebar.jsx` | Lists recent complaints/agent runs with current state pills, building tags, and click-to-inspect navigation. |
| **RunStatusBanner** | `frontend/src/components/RunStatusBanner.jsx` | Contextual alert banner for `AWAITING_APPROVAL`, `REJECTED`, `FAILED`, or API connectivity warnings. |

---

## 7. Frontend Architecture & Data Flow

1. **API Client (`frontend/src/services/apiClient.js`)**:
   - Thin `fetch` wrapper reading `import.meta.env.VITE_API_BASE_URL` (defaulting to `http://localhost:8000/api/v1`).
   - Normalizes DRF error envelopes into structured `ApiError` objects.
2. **Service Adapter (`frontend/src/services/fixflowService.js`)**:
   - Exposes `checkHealth()`, `createComplaint()`, `listComplaints()`, `getAgentRun()`, `approveRun()`, and `rejectRun()`.
   - Supports an explicit local simulation mode (`VITE_USE_MOCK_API=true` or automatic fallback toggle clearly surfaced in the UI) so all 8 stages and the approval gate can be tested end-to-end before the DRF backend is running, while keeping live API integration zero-change.
3. **Run Polling Hook (`frontend/src/hooks/useAgentRun.js`)**:
   - Polls `GET /api/v1/agent-runs/{run_id}/` while `state` is in an active non-terminal, non-paused state (`RECEIVED`, `PLANNING`, `EXECUTING_TOOLS`, `DRAFT_READY`, `EXECUTING`, `VERIFYING`).
   - Automatically stops polling at `AWAITING_APPROVAL`, `COMPLETED`, `REJECTED`, or `FAILED`.
4. **Styling & Accessibility**:
   - Tailwind CSS utility system with high-contrast operational status tokens, responsive two-column workspace (`RunHistorySidebar` + active `AgentRun` stage panels), keyboard-accessible controls, and clear confirmation states for destructive or external actions.
