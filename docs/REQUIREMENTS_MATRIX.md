# FixFlow Agent — PS-04 Requirements Compliance Matrix

**Reviewer:** Independent QA / judging review (qa-agent)
**Review date:** 2026-12-11
**Branch reviewed:** `qa-agent` at `c0ec8ba` (plus docs commits `402f40f`, `dba2798`)
**Official source:** [Edvinci AI Hackathon 2026 — PS-04 Open Innovation](https://www.edvinci.com/hackathons/edvinci-ai-hackathon-2026/problems/4), retrieved 2026-12-11
**Scope of evidence:** Every file tracked in this repository. At review time the repository contains `docs/` and `frontend/` only. No Django backend, no deployment configuration, no demo video and no live URL are present in this branch.

---

## 0. Status legend and evidence standard

| Status | Meaning |
| :--- | :--- |
| **Implemented** | Code exists in this repository **and** at least one executed check (automated test, build, or direct API call) demonstrates the behaviour. |
| **Partial** | Code or contract exists, but a required part is absent, simulated, or unverified. |
| **Pending** | Designed in the contract/architecture, but no implementation evidence exists. |
| **Missing** | Neither implementation nor artifact exists in this repository. |
| **Unknown** | Cannot be inspected from this branch (for example, backend-only behaviour). Never treated as passing. |

**Rules applied in this review**

1. A design document is not implementation evidence. `ARCHITECTURE.md` and `API_CONTRACT.md` were treated as intentions, not proof.
2. Simulation-only behaviour is evidence for the *frontend workflow*, never for a live AI/tool integration.
3. Backend requirements are marked **Unknown**, not "implemented", because no backend source, tests, or captured HTTP responses exist on this branch.
4. Judge requirements are quoted from the official PS-04 page. Internal contract requirements are labelled separately and are not presented as judge requirements.

### Checks actually executed for this matrix

| Check | Command | Result |
| :--- | :--- | :--- |
| Dependency install | `cd frontend && npm ci` | Passed, 235 packages |
| Automated tests | `cd frontend && npm test` | **10/10 passed** (2 files, 14.62 s) |
| Production build | `cd frontend && npm run build` | **Passed** (204.16 kB JS / 60.32 kB gzip, 17.80 kB CSS) |
| Dependency audit | `cd frontend && npm audit --omit=dev` | 0 vulnerabilities |
| Secret scan | `git grep` over tracked files | No credential values found; only `.env.example` placeholder text |
| Live E2E / backend / email / database | — | **Not executed** (no backend and no live URL in this branch) |

`npm test` output at review time:

```text
✓ src/__tests__/serviceAndState.test.js (6 tests)
✓ src/__tests__/workflowUI.test.jsx (4 tests)
Test Files  2 passed (2)
Tests       10 passed (10)
```

---

## 1. Official must-haves (7 features every entry needs)

| ID | Official requirement (verbatim intent) | Expected application behaviour | Evidence needed to prove completion | Test method | Status | What the repository actually shows / gap |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **MH-1** | A plain-language request from the user starts the agent. | A user types or pastes a free-text request; the agent starts without requiring a structured form. Structured hints may be optional enrichments. | Live UI or API accepting a single free-text field, a created run ID, and a plan generated from that text. | Live E2E on deployed app; submit only free text, no other fields. | **Partial** | `ComplaintIntakeForm.jsx` requires reporter name, email, building, room/zone and ≥10-char description before submit. Category/urgency have defaults. The description is plain language, but the request cannot start from plain language alone. No free-text-only path exists. |
| **MH-2** | A visible plan, then step-by-step progress showing which tool was used and why. | Plan rendered before/while execution; each step shows status, tool name and rationale; progress updates as the run advances. | Screenshot + live observation of plan steps and tool trace; API snapshot containing `plan[]` and `tool_executions[]`. | Live E2E; compare plan to executed tools; verify no unexecuted tool is displayed as run. | **Partial** | `AgentPlanPanel.jsx`, `ToolExecutionTrace.jsx`, `WorkflowStepper.jsx` implement the UI and were covered by `workflowUI.test.jsx` in simulation mode. The plan and tool trace are **hard-coded by `mockSimulation.js`**, not produced by Gemini. Tool rationale exists at plan-step level; there is no per-tool "why this call" field. Live backend behaviour is Unknown. |
| **MH-3** | At least two real tools or APIs (web search, calendar, spreadsheet, database, code runner, maps, email drafts, etc.). | At least two non-simulated integrations perform real work and return real evidence (e.g., PostgreSQL write/read, Resend provider message ID, campus asset API). | Tool calls visible in the trace with real outputs; backend tests; provider IDs; database rows retrievable independently. | Live E2E plus independent data lookup; inspect network tab for real endpoints. | **Missing** | In this branch the only "tools" are `lookup_building_zone`, `check_open_work_orders` and `find_on_call_technician`, all JavaScript functions in `mockSimulation.js` returning canned values. There is no HTTP client to Gemini, Supabase, Resend, or a campus system anywhere in the repository. The Django backend is claimed to be in progress elsewhere but is absent here; this cannot be counted as implemented. **This is the single largest scoring risk.** |
| **MH-4** | A confirmation step before any action that sends, pays, books, deletes or publishes. | The agent pauses before irreversible action, displays exactly what will happen, requires an explicit affirmative choice, and performs nothing if the user declines. | `AWAITING_APPROVAL` state in live API; no side effect before approval; approval record with actor/time; email only when explicitly authorized. | Live E2E: reach approval, confirm no work order/email exists, decline, verify zero side effects; then approve and verify exactly one. | **Partial** | Frontend gate is real: `ApprovalReviewCard.jsx` renders at `AWAITING_APPROVAL`, email authorization defaults to **unchecked**, and `workflowUI.test.jsx` verifies `send_email: false` leads to `skipped_by_user`. However, enforcement is client-side only. The API contract defines the server check, but no server code or test exists here, so a judge calling the API directly cannot be shown to be blocked. |
| **MH-5** | Safe failure: when a tool fails or the model isn't sure, the agent says so and retries, asks, or stops cleanly. | Tool/model errors surface with a human-readable reason; partial trace preserved; retry or clarification offered; no completion claim; no duplicate side effects on retry. | Injected-failure test transcript; `FAILED` state with error; retry idempotency evidence; UI banner. | Live E2E: disable database, force invalid model output, force Resend error; observe state and side effects. | **Partial** | UI supports `FAILED` (`RunStatusBanner.jsx`) and a manual Retry button (`POST /retry/` in contract; `retryRun` in service). But the simulation exposes **no way to fail** — `mockSimulation.advanceRun` never throws, and `retryRun` simply resets state to `RECEIVED`. No retry/backoff, no model-uncertainty path, and no test of failure recovery. The judge-requested "make one step fail" scenario has no rehearsed path. |
| **MH-6** | A finished result the user can use straight away. | A real, persisted, assigned work order with a number, assignee, SLA and verification evidence; optionally a real sent email. | Persisted record fetchable after the run; work-order number; verification checks with real evidence; email provider ID if sent. | Live E2E; re-fetch work order independently; open email in test inbox. | **Partial** | `FinalResultCard.jsx` renders a work-order number and email status. In simulation these are `SIM-WO-2026-0042` and `[SIMULATED]` text; nothing is persisted beyond in-memory `Map`, which is lost on reload. The UI is honest via `is_simulated` badges, but the result is not usable by a real facilities team. Live result: Unknown. |
| **MH-7** | README must state the user, the task, and the time it takes by hand vs the agent. | Named real user/role, described recurring task, measured manual duration, measured agent duration, plus what it does / how to run / how AI is used (submission requirement). | README sections with concrete names and timings; setup commands; AI usage description. | Read README; time the task manually and with the agent. | **Missing** | `README.md` is eight lines: objective, planned technology, "Initial development." It contains no named user, no task narrative, no time comparison, no setup instructions, no AI usage explanation. PS-04 explicitly lists this as a must-have and as part of the submission checklist. |

**Must-have tally: 0 Implemented, 5 Partial, 2 Missing, 0 Unknown.** Not judge-ready.

---

## 2. Official guardrails

| ID | Official guardrail | Expected behaviour | Evidence needed | Test method | Status | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **G-1** | Never send, pay, delete or publish without the user's explicit yes. | Server rejects irreversible execution unless an authenticated, explicit approval is recorded; declining creates nothing. | 401/403/409 on unapproved calls; side-effect counters; approval audit record. | Direct API calls bypassing the UI; reject path; replay. | **Partial** | UI default-deny is correct and tested. Server-side enforcement, authentication and audit identity are not present in this branch. See SEC-01, SEC-03. |
| **G-2** | Keep API keys on the server, never in the browser. | No Gemini/Supabase/Resend key in source, client bundle or `VITE_*`; backend reads env vars only. | Secret scan of repo and built bundle; env examples contain placeholders only. | Static scan + bundle inspection. | **Partial** | Tracked frontend has no secret values; `.env.example` contains only `VITE_API_BASE_URL` and `VITE_USE_MOCK_API`; built bundle contains only the default localhost URL. No backend exists here, so server-side handling cannot be verified. |
| **G-3** | Use test accounts and sample data, not anyone's real inbox, money or private files. | Demo uses fictional reporters, campus sample data and a controlled test recipient/domain; no real staff PII; email provider in test mode. | Documented test data; Resend test domain; seeded fictional records. | Inspect data + send test. | **Partial** | Simulation uses fictional names/emails (`campus.edu`) and clearly labels every run `SIMULATED`. Live mode has no seeded data, no recipient allowlist and no documented test-account policy. |

---

## 3. How judges will test the live app

| ID | Judge action (official) | Expected FixFlow behaviour | Pass condition | Status | Gap |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **J-1** | Run the main task from the README end to end on the live app. | A public URL opens; the documented example produces a completed work order. | A judge can complete the flow without developer help, in one session. | **Missing** | No live URL and no deployment config in the repository; README documents no task or run steps. Cannot be executed. |
| **J-2** | Give a variation of the task not demoed. | A different building/category/urgency (and ideally a non-English or ambiguous request) is triaged sensibly. | Correct category/priority/assignee, no crash, no fabricated data. | **Partial** | Simulation varies by `category_hint`/`urgency_hint` only; duplicate detection is hard-coded to 0; no language or ambiguity handling. Unknown for the live model. |
| **J-3** | Make one step fail and watch recovery. | The agent states the failure, preserves the trace, retries/asks/stops cleanly and never claims success. | Visible honest failure + no duplicate side effects + recoverable retry. | **Pending** | No failure-injection mechanism, no forced-error demo, no test evidence. The simulation cannot fail. |
| **J-4** | Check that an irreversible action asks for confirmation first. | Approval gate appears before work-order creation/email; nothing happens on decline. | Decline produces zero work orders and zero emails; approval required for both. | **Partial** | Automated simulation test proves the UI gate and default-unchecked email. Direct API enforcement and real email side effects are unverified. |

---

## 4. Submission checklist

| ID | Official item | Required evidence | Status | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **S-1** | Public GitHub repository with README covering what it does, how to run it, and how it uses AI. | Public repo URL; complete README. | **Partial** | Remote is `github.com/fjprojects/fixflow-agent.git`; visibility could not be confirmed from the repo. README content is insufficient (see MH-7 and §7). |
| **S-2** | Live link anyone can open. | Working public URL. | **Missing** | No Vercel/Netlify/Render config, no Dockerfile, no URL in README. |
| **S-3** | Demo video of up to 3 minutes. | Video link (YouTube/Drive/Loom). | **Unknown** | No video or link in the repository; may exist outside it. |
| **S-4** | Submit under Open innovation track with short problem/user/AI description. | Submission form completed. | **Unknown** | Not verifiable from the repository. |

---

## 5. Bonus points (optional, but relevant to first place)

| ID | Official bonus | Status | Evidence / gap |
| :--- | :--- | :--- | :--- |
| **B-1** | Memory between sessions (preferences, past results). | **Missing** | Simulation store is in-memory and reset on reload. No persistence, no user preferences, no cross-session history. |
| **B-2** | The agent checks its own output before handing it over. | **Partial** | A verification panel and `verification.checks[]` contract exist, and the simulation produces three checks. But checks are hard-coded `passed: true`; they re-assert the same code path that produced the result rather than independently re-reading the database or provider. "Agent checks its own output" is demonstrated only cosmetically. |
| **B-3** | Works in more than one language. | **Missing** | UI strings and prompts are English-only. No language detection, translation or localized output. A Malayalam complaint is accepted as UTF-8 text but its handling is untested; see TC-05. |
| **B-4** | Small evaluation: 5–10 test tasks with success count. | **Missing** | No evaluation dataset, harness, or reported accuracy. |

---

## 6. Internal contract requirements (not judge requirements)

These come from `docs/ARCHITECTURE.md` / `docs/API_CONTRACT.md`. They are tracked because a judge will notice inconsistencies between the demo and the documentation.

| ID | Internal requirement | Status | Evidence / contradiction |
| :--- | :--- | :--- | :--- |
| **I-1** | 10-state machine with pause at `AWAITING_APPROVAL`; polling only in active states. | **Implemented** | `frontend/src/types/agent.js`; `serviceAndState.test.js` passes for pause/completed/failed stage mapping. Polling set excludes pause/terminal states. |
| **I-2** | No email/work order before explicit approval; `send_email` explicit boolean, default false. | **Implemented (UI)** | `ApprovalReviewCard.jsx` defaults `sendEmail` false; `fixflowService.approveRun` throws without a boolean; tests pass. Live server enforcement Unknown. |
| **I-3** | Idempotent approval: repeated requests with the same key return the original result. | **Contradiction / Partial** | Contract requires the key; the live service sends one (`serviceAndState.test.js` asserts the header). But the key is generated as a **default parameter per call** in `fixflowService.js`, and `useAgentRun.approveRun` calls the service without persisting or reusing a key. A retry after a timeout or a genuine double-submit therefore sends a different key; idempotency is defeated. See SEC-03. |
| **I-4** | `email_dispatch.status = sent` only with a real provider message ID; `skipped_by_user` when declined. | **Partial** | Simulation writes `sent` with `sim_re_*` ID when authorized and labels the run `SIMULATED`. The enum value is identical to live success, so screenshots/exports can mislead. No Resend integration exists to verify live behaviour. |
| **I-5** | Verification must record concrete evidence (work-order ID, provider ID, DB persistence). | **Partial** | Simulation's `work_order_persisted` check says "passed: true" while its own detail says "no PostgreSQL write". This is a self-contradicting success claim; see SEC-07. |
| **I-6** | `tool_executions` must contain only tools actually invoked. | **Partial** | The UI does not invent rows. The simulation *does* synthesize tool calls (labelled simulated), which is acceptable only while the simulation banner is visible. Live behaviour Unknown. |
| **I-7** | Standard error envelope `{error:{code,message,details}}` normalised to `ApiError`. | **Implemented (client)** | `apiClient.js` parses the envelope; network failures become `NETWORK_UNREACHABLE`. No backend to produce the envelope. |
| **I-8** | Health check reports dependency readiness. | **Partial** | Contract returns `dependencies.database/gemini/resend`; `AppShell` only reads top-level `status === 'ok'`. A degraded dependency would still display "DRF Backend Connected". |
| **I-9** | Retry a `FAILED` run without losing complaint details. | **Pending** | Contract defines `POST /retry/`; UI button exists; simulation resets state. The run is only `FAILED` if the backend sets it, and no failure path is implemented or tested. Retry safety (idempotency, partial side effects) is undefined. |
| **I-10** | Rejected runs produce zero side effects and zero emails. | **Implemented (simulation)** | `rejectRun` sets `REJECTED`, empty work order, `email_preview.status = not_sent`; UI test asserts no "Work Order Finalized". Live DB/email side effects unverified. |

---

## 7. Architecture / contract contradictions and gaps

| ID | Severity | Finding | Why it matters at judging | Recommended resolution |
| :--- | :--- | :--- | :--- | :--- |
| **C-01** | Critical | **No backend implementation in this branch**, although architecture and API contract describe one. | MH-3 and "it works" (30%) cannot be demonstrated; every backend claim is Unknown. | Merge/verify the Django backend on the demo branch; run the contract tests; capture real responses. |
| **C-02** | Critical | **No deployment artifact or live URL.** | "Live link anyone can open" is a submission requirement and the first judging action. | Deploy frontend + backend; put the URL and a smoke-test account in README. |
| **C-03** | High | **README omits MH-7 and setup.** | A required must-have is missing; judges cannot run the documented task. | Rewrite README with named user, manual vs agent timing, setup, AI usage, demo script. |
| **C-04** | High | **Plain-language intake is actually a six-field form.** | MH-1 is weakened; a judge pasting a complaint is blocked by required fields. | Add a single free-text intake that derives building/room/category, or clearly support "description only" with clarification prompts. |
| **C-05** | High | **"Duplicate check" is fake in simulation** (`open_matches: 0` hard-coded). | Judge variation test (TC-02) will create a second work order; this is exactly the "repeats itself" failure PS-04 warns about. | Implement real duplicate lookup against open work orders; show match IDs and require an override reason to proceed. |
| **C-06** | High | **Idempotency key generated per request, not per approval intent.** | Repeated submission (TC-11) can duplicate work orders/emails, violating the stated invariant. | Generate and store one key when the approval card opens; reuse across retries; persist mapping server-side with a unique constraint. |
| **C-07** | High | **No authentication or authorization in the API contract.** | Unauthorized approvals and complaint PII access are critical; judges may probe the API. | Add session/SSO auth, role checks, server-derived approver identity, and object-level permissions. |
| **C-08** | High | **Email recipient is freely editable with no allowlist.** | A prompt injection or careless edit can send campus data to an external address; email abuse. | Allowlist campus domains, cap recipients, rate-limit, and never let model output select recipients. |
| **C-09** | Medium | **Verification checks are hard-coded green, including a persistence check with "no PostgreSQL write".** | Undermines the strongest differentiator (self-verification) and risks a false-success accusation. | Make checks real read-backs; use `not_applicable` for skipped email; never report `passed` without evidence. |
| **C-10** | Medium | **Email-provider failure semantics undefined.** | On Resend failure it is unclear whether the work order exists, whether the run is `FAILED` or `COMPLETED`, and whether re-approval duplicates it. | Define: persist work order first, record `email_status=failed`, expose a retry-email action gated by approval, never auto-resend. |
| **C-11** | Medium | **Health dependency data ignored by UI.** | A judge may see "Connected" while Gemini/Resend/DB is down, then watch a failed run. | Render per-dependency status and a degraded banner. |
| **C-12** | Medium | **No failure injection or rehearsed recovery path.** | J-3 (make a step fail) is a stated judging action; the simulation cannot fail. | Add a documented demo switch or scenario (e.g., Resend unavailable, invalid model output) and rehearse it. |
| **C-13** | Low | **Contract response examples are incomplete/ambiguous** (approve shows a partial object; reject shows approval fields at top level). | Backend and frontend may disagree on the response shape during integration. | Freeze the response schema; add contract tests returning the full `AgentRun`. |
| **C-14** | Low | **Client email validation is disabled** (`noValidate` on the form, `type=email` only). | Invalid addresses reach the backend; Resend rejects them and failure handling is untested. | Validate format client-side for UX and server-side for integrity; show field-level errors. |
| **C-15** | Low | **`DRAFT_READY` is an externally visible state with no UI action.** | Judges may see a brief "Draft Ready" state with no explanation. | Keep it internal or render an explicit "preparing approval" message. |

---

## 8. Compliance scorecard against the official rubric

Weights are the official ones. Scores are the QA reviewer's estimate from repository evidence, **not a judge score**; they assume the demo runs from this branch as-is.

| Criterion | Weight | Current estimate | Basis |
| :--- | :--- | :--- | :--- |
| **It works** | 30 | **0–6 / 30** | No live link, no backend in branch; only a local simulation. |
| **Use of AI** | 25 | **0–6 / 25** | No Gemini client, prompt, retrieval or real tool calling in this branch; plan/tools are canned JS. |
| **Engineering** | 20 | **11–15 / 20** | Clean, readable React modular structure; 10 passing tests; production build; 4 meaningful commits. Deductions: no backend, weak README, no deployment config, no contract tests. |
| **Usefulness** | 15 | **10–13 / 15** | Clear, real campus operations problem with a credible operator persona and strong safety framing. Deduction: no named real user, no measured time saving. |
| **Demo** | 10 | **0 / 10** | No demo video in the repository. |
| **Total** | **100** | **≈ 32 / 100** | Not competitive for first place until C-01, C-02, C-03 and C-05/C-06 are resolved. |

**First-place blockers (must fix before submission):** real backend with Gemini + two real tools; public live URL; complete README with the required user/task/time comparison; a rehearsed failure-recovery path; real duplicate detection; corrected idempotency; authentication for approvals. Frontend polish is already competitive; the missing live system is the decisive gap.

---

## 9. Traceability

| Official item | Test cases | Security findings | QA gate |
| :--- | :--- | :--- | :--- |
| MH-1 | TC-01, TC-04, TC-05 | SEC-04 | QG-1, QG-9 |
| MH-2 | TC-01, TC-06, TC-12 | SEC-07 | QG-1, QG-2 |
| MH-3 | TC-01, TC-07, TC-08 | SEC-05, SEC-17 | QG-2 |
| MH-4 | TC-09, TC-10, TC-11, TC-14 | SEC-01, SEC-03 | QG-3, QG-4 |
| MH-5 | TC-06, TC-07, TC-08, TC-12 | SEC-10, SEC-11 | QG-5 |
| MH-6 | TC-01, TC-10, TC-12 | SEC-07 | QG-1, QG-2 |
| MH-7 | — (artifact review) | — | QG-6 |
| Guardrail G-1 / J-4 | TC-09, TC-10, TC-14 | SEC-01, SEC-03, SEC-06 | QG-3, QG-4 |
| Guardrail G-2 | — (static scan) | SEC-19 | QG-7 |
| Guardrail G-3 | TC-15, TC-16 | SEC-02, SEC-06 | QG-3, QG-10 |
| J-3 (safe failure) | TC-06, TC-07, TC-08, TC-12 | SEC-10, SEC-11 | QG-5 |
