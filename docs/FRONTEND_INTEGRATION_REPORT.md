# FixFlow Agent — Frontend Integration Readiness Audit

**Audit Date:** 2026-12-12  
**Frontend Branch Audited:** `origin/frontend-agent` (`6847507`)  
**Backend Branch Audited:** `origin/backend-agent` (`447ba29`)  
**Scope:** Read-only compatibility, error-handling, security, and UI readiness audit prior to live backend integration. No backend files, contracts, or branches were modified or merged.

---

## 1. Executive Summary

The React frontend on `frontend-agent` aligns cleanly with the core `/api/v1` REST structure and state machine defined in `docs/API_CONTRACT.md`. However, inspecting `origin/backend-agent` commit `447ba29` (`fix(backend): verification-state correctness, Gemini tool selection, approval security/concurrency, notification retry`) reveals **several critical behavioral and endpoint gaps** that must be fixed in the frontend before live integration:

1. **Partial Notification Failure (`EMAIL_DISPATCH_FAILED`) Misrepresentation**: When work order persistence succeeds but Resend email dispatch fails, the backend sets `state: "FAILED"`, populates `error.code: "EMAIL_DISPATCH_FAILED"`, and **also populates `final_result`**. Currently `FinalResultCard.jsx` renders whenever `run.final_result` is truthy using emerald success styling (`"Work Order Finalized"`), which will display a misleading green success card during a `FAILED` run.
2. **Missing Notification-Only Retry Integration (`POST /api/v1/agent-runs/{run_id}/retry-notification/`)**: Commit `447ba29` introduced a dedicated notification-only retry endpoint (with `Idempotency-Key` support) so persisted work orders are never recreated when only email delivery fails. The frontend currently lacks `retryNotification()` and does not detect `error.details.notification_retry_available`.
3. **Missing Runtime `X-Approval-Token` Support**: When `APPROVAL_API_TOKEN` is set or `DJANGO_DEBUG=false` on the backend, `approve`, `reject`, `retry-notification`, and `retry` (on persisted work orders) enforce `X-Approval-Token` and return `403 PERMISSION_DENIED`. The frontend must never store this token in `VITE_*` env vars, and currently lacks a runtime/in-memory operator token prompt for `403` responses.
4. **Timeout Risk on Synchronous Complaint Creation (`POST /api/v1/complaints/`)**: The backend executes Gemini planning + up to 5 tools synchronously inside `ComplaintViewSet.create()`. With `GEMINI_TIMEOUT_SECONDS=15` and `GEMINI_MAX_RETRIES=1`, creation can exceed the frontend's `15000 ms` `DEFAULT_TIMEOUT_MS`, risking premature client-side `408 REQUEST_TIMEOUT` aborts.
5. **Stale UI State on `409 Conflict` & Hidden Field Validation Details**: On concurrent approvals (`409 INVALID_STATE_TRANSITION`), the frontend does not automatically re-fetch `GET /agent-runs/{run_id}/` to sync UI state, and `apiClient.js` drops `error.details` when formatting `400 VALIDATION_ERROR` messages.

---

## 2. Endpoint-by-Endpoint Compatibility Matrix

### 2.1 Compatible Endpoints

| Endpoint | Backend Implementation (`origin/backend-agent`) | Frontend Implementation (`origin/frontend-agent`) | Status & Notes |
| :--- | :--- | :--- | :--- |
| `GET /api/v1/health/` | `HealthView.get`: returns `200` (`status: "ok"`) or `503` (`status: "degraded"`), `dependencies: { database, gemini, resend }`. | `fixflowService.checkHealth()` + `useAgentRun.refreshHealth()` (`6000ms` timeout). | **Compatible**, though `503` degraded responses throw `ApiError` and collapse to `{ status: 'offline' }` in `refreshHealth()` rather than surfacing `degraded` DB status. |
| `POST /api/v1/complaints/` | `ComplaintViewSet.create`: validates `ComplaintSerializer`, creates `Complaint` + `AgentRun`, runs `orchestrator.run_agent(run)` synchronously, returns `201` `{ complaint, agent_run }`. | `fixflowService.createComplaint()` validates required fields and asserts `res.agent_run?.id`. | **Compatible schema**, **Timeout Risk** (`15s` client timeout vs up to ~30s+ backend Gemini retry + tools). |
| `GET /api/v1/complaints/` | `ComplaintViewSet.list`: supports `?state=`, `LimitOffsetPagination` (`PAGE_SIZE=25`), returns `{ count, next, previous, results }` via `ComplaintListSerializer`. | `fixflowService.listComplaints({ limit, offset, state })` validates `results` array. | **Compatible**, though `DashboardView` derives total count from `complaints.length` instead of `data.count` if records exceed `limit=50`. |
| `GET /api/v1/agent-runs/{run_id}/` | `AgentRunViewSet.retrieve`: returns full `AgentRunSerializer` snapshot (`id`, `complaint`, `state`, `error`, `plan`, `tool_executions`, `draft_work_order`, `email_preview`, `approval`, `verification`, `final_result`, `created_at`, `updated_at`). | `fixflowService.getAgentRun()` + `useAgentRun` polling loop. | **Compatible**. Commit `fcb8841` added `open_matches` on `search_existing_complaints` as well as `check_open_work_orders`, matching `getExecutionTimelineSteps` and `ComplaintHistoryView`. |
| `POST /api/v1/agent-runs/{run_id}/approve/` | `AgentRunViewSet.approve`: checks `_check_approval_token`, replays `Idempotency-Key` via `IdempotencyRecord`, validates `ApproveSerializer` (`approved_by`, required boolean `send_email`, `overrides`, `operator_notes`), returns `200` `AgentRunSerializer` or `409 ApiConflict`. | `fixflowService.approveRun()` enforces `typeof send_email === 'boolean'`, sends `Idempotency-Key` UUID, passes `overrides` and `operator_notes`. | **Compatible schema**, but missing `X-Approval-Token` support for secured deployments, missing `409` auto-refresh, and partial-failure UI bug on `EMAIL_DISPATCH_FAILED`. |
| `POST /api/v1/agent-runs/{run_id}/reject/` | `AgentRunViewSet.reject`: checks `_check_approval_token`, validates `RejectSerializer` (`rejected_by`, `reason` min 5 chars), returns `200` `AgentRunSerializer` (`REJECTED`) or `409`. | `fixflowService.rejectRun()` validates `reason.trim().length >= 5`, sends `rejected_by` + `reason`. | **Compatible schema**; missing `X-Approval-Token` support when token auth is enabled and missing `409` auto-refresh. |
| `GET /api/v1/work-orders/` | `WorkOrderViewSet.list`: paginated `{ count, next, previous, results }` using `WorkOrderSerializer` (includes `assigned_to_email`, `sla_target_minutes`, `safety_notes`, `action_items`, `email_status`, `provider_message_id`). | `fixflowService.listWorkOrders()` validates `results` array; `WorkOrdersView` renders list + details. | **Compatible**, though `WorkOrdersView` does not yet render the newly exposed `assigned_to_email`, `sla_target_minutes`, `safety_notes`, `action_items`, or `provider_message_id` when `runCache` is cold, and does not highlight `email_status === 'failed'`. |

### 2.2 Incompatible / Unimplemented Endpoints & Behaviors

| Feature / Endpoint | Backend Reality (`447ba29`) | Current Frontend Behavior | Impact |
| :--- | :--- | :--- | :--- |
| `POST /api/v1/agent-runs/{run_id}/retry-notification/` | Exists as a dedicated `AgentRunViewSet` action with `_check_approval_token` and `Idempotency-Key` replay. Retries Resend delivery only without recreating `WorkOrder`. | **Not implemented** in `fixflowService.js`, `mockSimulation.js`, `useAgentRun.js`, or UI components. | **High** — Operators cannot cleanly trigger notification-only recovery with `Idempotency-Key`. |
| `POST /api/v1/agent-runs/{run_id}/retry/` (dual behavior) | If no `WorkOrder` exists: resets run and re-runs triage (no approval token required). If `WorkOrder` exists with `email_status == "failed"`: requires `_check_approval_token` and runs `retry_notification`. Otherwise returns `409`. | `fixflowService.retryRun()` calls `/retry/` without `Idempotency-Key` or `X-Approval-Token`, and `RunStatusBanner` labels it generically `"Retry Run"`. | **High** — Misleading label for partial email failure and fails with `403` when approval token is enabled. |
| Partial Failure (`state: "FAILED"` + `final_result !== null`) | In `_finalize_verification`, when Resend fails after `WorkOrder` persistence, `state = "FAILED"`, `error.code = "EMAIL_DISPATCH_FAILED"`, `error.details.notification_retry_available = true`, **and `final_result` is non-null**. | `FinalResultCard.jsx` renders whenever `run.final_result` is truthy using green `bg-emerald-50` and `"Work Order Finalized: ..."`. | **Critical UI Bug** — Displays a green "Work Order Finalized" card for a `FAILED` run. |
| Approval Endpoint Auth (`X-Approval-Token`) | `_check_approval_token` enforces `X-Approval-Token` when `APPROVAL_API_TOKEN` is set, and returns `403 PERMISSION_DENIED` whenever `DJANGO_DEBUG=false` and no token is configured. | `apiClient.js` does not attach `X-Approval-Token`; UI has no runtime operator token modal/input on `403`. | **High** — Approvals/rejections/notification retries are blocked in production-mode backends (`DJANGO_DEBUG=false`). |

---

## 3. Detailed Readiness Audit Against Required Scenarios

| Scenario | Audit Verdict | Findings & Gaps |
| :--- | :--- | :--- |
| **COMPLETED** | **Ready** | Polling stops cleanly (`ACTIVE_POLLING_STATES` excludes `COMPLETED`); `VerificationPanel` shows DB, SLA, and Resend checks; `FinalResultCard` shows `work_order_number` and `email_status` (`sent` or `skipped_by_user`); `WorkOrdersView` refreshes. |
| **FAILED** (Pre-approval failure) | **Mostly Ready** | Polling stops; `RunStatusBanner` displays `run.error.message` and `"Retry Run"`; `getStageStatuses` infers failed stage. **Gap**: `AgentActivityView` and `RunStatusBanner` do not check `error.details.notification_retry_available` to distinguish pre-approval failures from post-approval email failures. |
| **REJECTED** | **Ready** | Polling stops; `RunStatusBanner` shows rejection reason; `ApprovalReviewCard` locks inputs and records decision; rejected runs are excluded from `WorkOrdersView`. |
| **Partial Notification Failure** (`EMAIL_DISPATCH_FAILED`) | **Needs Fix** | 1. `FinalResultCard.jsx` renders green `"Work Order Finalized"` alongside the failure banner because `run.final_result` is populated.<br>2. No `"Retry Notification Email Only"` CTA wired to `/retry-notification/` with `Idempotency-Key`.<br>3. `WorkOrdersView` does not visually flag `email_status === 'failed'` as a partial failure requiring retry.<br>4. `getExecutionTimelineSteps()` marks step 7 (`Executing approved actions`) as `completed` when `state === 'FAILED'`? Wait: step 7 checks `state === FAILED && approval === APPROVED -> 'failed'` (accurate), and step 8 marks `failed` when `verification.status === 'failed'` (accurate). |
| **Missing API Credentials** (Backend `GEMINI_API_KEY` / `RESEND_API_KEY` unset) | **Partial** | Backend falls back to deterministic planner when `GEMINI_API_KEY` is unset and reports `dependencies.gemini` / `resend` as `"not_configured"` in `/health/`. Frontend `AppShell` only shows `"DRF Backend Connected"` vs `"Backend Offline"` and does not surface `dependencies.gemini === "not_configured"` or `dependencies.resend === "not_configured"` warnings to operators. |
| **Backend Unavailable** | **Ready** | `apiClient.js` raises `NETWORK_UNREACHABLE` (`status: 0`) or `REQUEST_TIMEOUT` (`408`), `AppShell` shows `"Backend Offline"`, `DashboardView` shows retryable error banner + empty states without faking data. |
| **Approval Conflicts (`409`)** | **Needs Fix** | `useAgentRun.js` displays the `409` error message, but leaves the stale `AWAITING_APPROVAL` snapshot in `activeRun` instead of automatically calling `fetchRunSnapshot(runId)` to refresh the true state (`EXECUTING` / `COMPLETED` / `REJECTED`). |
| **Duplicate Requests / Idempotency** | **Mostly Ready** | `approveRun` generates a fresh `Idempotency-Key` per call via `generateIdempotencyKey()`, and `isActing` disables buttons during flight. **Improvement**: `ApprovalReviewCard` should reuse the same `idempotencyKey` if the operator retries the exact same approval attempt after a transient network timeout, resetting the key only when draft overrides/payload change; also `retryNotification` must send `Idempotency-Key`. |
| **Notification-Only Retry** | **Missing** | Must be added in `fixflowService.js`, `mockSimulation.js`, `useAgentRun.js`, `RunStatusBanner.jsx`, `FinalResultCard.jsx`, and `AgentActivityView.jsx`. |
| **Error Envelopes (`400` / `403` / `409` / `503`)** | **Needs Fix** | `apiClient.js` captures `details`, but `useAgentRun.js` only reads `err.message`, hiding field-level `400` validation errors (`error.details`) such as invalid `overrides.assigned_to_email` or `description` length. |

---

## 4. Missing UI Functionality & Required Integration Fixes

### Required Fixes Before Live Backend Integration

1. **Fix `FinalResultCard.jsx` for Partial Failure (`state === 'FAILED'`)**:
   - Do not render `"Work Order Finalized"` in emerald success styling when `run.state === 'FAILED'` or `run.final_result.email_status === 'failed'`.
   - Render an amber/rose **"Partial Execution: Work Order Persisted, Notification Failed"** state showing the persisted `work_order_number`, the failure summary, and an explicit `"Retry Notification Email Only"` action when `run.error?.details?.notification_retry_available` is `true`.
2. **Add `retryNotification(runId)` Service & Hook Flow**:
   - Add `retryNotification(runId, { idempotencyKey, signal })` in `fixflowService.js` calling `POST /api/v1/agent-runs/${runId}/retry-notification/` with `Idempotency-Key`.
   - Implement matching behavior (including a testable simulated Resend failure toggle/path) in `mockSimulation.js`.
   - Update `RunStatusBanner.jsx` and `AgentActivityView.jsx` to call `retryNotification` when `run.error?.details?.notification_retry_available` is `true`, and `retryRun` only when no work order exists yet.
3. **Add Safe Runtime `X-Approval-Token` Handling**:
   - **Security invariant**: Never read or store `APPROVAL_API_TOKEN` in `VITE_*` environment variables or `localStorage`.
   - Store an optional operator-entered approval token strictly in React memory (`useState` / `useRef`), passed per-request as `X-Approval-Token` when provided.
   - When `approve`, `reject`, or `retry-notification` returns `403 PERMISSION_DENIED`, prompt the operator cleanly in the Approval / Status UI to enter the deployment approval token (or notify them if the backend has `DJANGO_DEBUG=false` without a configured `APPROVAL_API_TOKEN`).
4. **Increase `POST /complaints/` Timeout & Surface `error.details`**:
   - Raise `createComplaint` timeout from `15000 ms` to `45000 ms` in `fixflowService.js` to accommodate synchronous backend Gemini + retry + tool execution.
   - Format `ApiError.details` key/value pairs in `useAgentRun.js` / `apiClient.js` so DRF field validation errors (`400 VALIDATION_ERROR`) appear clearly in the UI alert.
5. **Auto-Refresh Run Snapshot on `409 Conflict`**:
   - In `useAgentRun.js`, when `approveRun` or `rejectRun` catches `err?.status === 409`, re-fetch `getAgentRun(runId)` and refresh `complaints`/`workOrders` so the UI immediately reflects the winning concurrent decision.
6. **Surface Backend Dependency Readiness & Work-Order Serializer Fields**:
   - Show subtle capability warnings in `AppShell` or `DashboardView` if `/health/` returns `dependencies.gemini === 'not_configured'` or `dependencies.resend === 'not_configured'`.
   - Display `assigned_to_email`, `sla_target_minutes`, `safety_notes`, `action_items`, `provider_message_id`, and `email_status === 'failed'` alerts directly in `WorkOrdersView.jsx`.
   - Track `complaintsTotalCount` (`data.count`) for Dashboard KPI accuracy.

---

## 5. Proposed API Contract Update (For Review — Not Applied)

Per audit boundaries, `docs/API_CONTRACT.md` has **not** been modified. Once approved by backend/QA leads, `docs/API_CONTRACT.md` should be updated to document the already-implemented backend behavior in `447ba29`:
- Add `POST /api/v1/agent-runs/{run_id}/retry-notification/` (with `Idempotency-Key` support and `409` guards).
- Document optional `X-Approval-Token` header and `403 PERMISSION_DENIED` behavior when `APPROVAL_API_TOKEN` is configured or `DJANGO_DEBUG=false`.
- Document the partial-failure `EMAIL_DISPATCH_FAILED` response shape (`state: "FAILED"` with populated `final_result`, `error.details.notification_retry_available: true`, and `work_order_id`/`work_order_number`).
- Document the full `WorkOrderSerializer` fields returned by `GET /api/v1/work-orders/` (`assigned_to_email`, `sla_target_minutes`, `safety_notes`, `action_items`, `provider_message_id`).
- Document `search_existing_complaints` alongside `check_open_work_orders` in the `tool_executions` example.

---

## 6. Security & Isolation Verification

- **No Secrets in Frontend Source or Env**: Inspected `frontend/.env.example` (`VITE_API_BASE_URL`, `VITE_USE_MOCK_API` only) and `frontend/src/`. Zero Gemini, Supabase, Resend, or approval tokens exist in source code or build output.
- **Demo Mode Separation**: `AppShell.jsx`, `RunStatusBanner.jsx`, and `FinalResultCard.jsx` visibly label simulated execution as `DEMO MODE` and never claim real PostgreSQL persistence or Resend delivery during simulation.

---

## 7. Actual Test & Production Build Results

Executed on `frontend-agent` (`6847507`) prior to writing this report:

- **Vitest (`npm test` in `frontend/`)** — *All tests use mocked `fetch` or the local `DEMO MODE` simulation store; these are isolated frontend unit/UI tests, not live Django backend integration tests.*
  - `src/__tests__/serviceAndState.test.js`: **7 passed**
  - `src/__tests__/screensAndNavigation.test.jsx`: **3 passed**
  - `src/__tests__/workflowUI.test.jsx`: **4 passed**
  - **Total:** **3 test files passed, 14 tests passed (0 failed)** in `14.42s`.
- **Production Build (`npm run build` in `frontend/`)**:
  - `vite build` succeeded (`1603 modules transformed` in `6.62s`).
  - Outputs: `dist/index.html` (`0.53 kB`), `dist/assets/index-BzvSU1_d.css` (`29.73 kB`), `dist/assets/index-BpTUll3p.js` (`274.14 kB`).

---

## 8. Remaining Integration Risks

1. **Synchronous `POST /complaints/` Latency Under Cold/Retry Gemini Calls**: If Gemini takes >15s + retry + tool latency, browser or reverse-proxy timeouts must exceed ~45s to avoid duplicate submissions from user retries.
2. **CORS Headers on Deployed Origins**: Backend `CORS_ALLOWED_ORIGINS` defaults to `localhost:5173` / `127.0.0.1:5173`; deployed frontend URLs must be added on the backend, and `CORS_ALLOW_HEADERS` already permits `idempotency-key` and `x-approval-token`.
3. **No Live End-to-End Test Executed Yet**: Compatibility against live PostgreSQL/Supabase, Gemini, and Resend on `backend-agent` remains unverified until the required frontend integration fixes are applied and tested against a running Django server.
