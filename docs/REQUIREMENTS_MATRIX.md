# FixFlow Agent — PS-04 Requirements Compliance Matrix (Revision 2)

**Audit date:** 2026-12-12
**Branch:** `qa-agent` at merge `635142f` (backend `447ba29`, frontend `6847507`)
**Official source:** [Edvinci AI Hackathon 2026 — PS-04 Open Innovation](https://www.edvinci.com/hackathons/edvinci-ai-hackathon-2026/problems/4), retrieved 2026-12-12
**Companion documents:** `QA_REPORT.md`, `JUDGE_TEST_CASES.md`, `SECURITY_REVIEW.md`

---

## 0. Status legend and evidence standard

| Status | Meaning |
| :--- | :--- |
| **Implemented** | Present in code and exercised by a test or the live local HTTP probe. |
| **Partial** | Present but incomplete, unverified live, or contradicted elsewhere. |
| **Missing** | Not present. |
| **Unknown** | Cannot be verified from this repository. |
| **Blocked** | Cannot be assessed because a required environment (public URL, credentials) does not exist. |

**Evidence standard:** "implemented" requires code **and** an executed check. Mock-only tests are labelled as such and never count as live proof. Documentation is treated as intent, not evidence.

**Checks executed for this matrix**

| Check | Result |
| :--- | :--- |
| `python manage.py test fixflow.tests` | 54 tests, OK (2 live skipped) |
| `npm test` | 14 tests passed |
| `npm run build` | Passed, 274 kB JS / 73.7 kB gzip |
| `python manage.py check --deploy` | 7 warnings |
| Real HTTP end-to-end probe (SQLite, no credentials) | 14 observed outcomes |
| Secret scan | No credential values |
| `npm audit --omit=dev` | 0 vulnerabilities |

---

## 1. Official must-haves (7 features every entry needs)

| ID | Official requirement | Expected | Status | Evidence / gap |
| :--- | :--- | :--- | :--- | :--- |
| **MH-1** | "A plain-language request from the user starts the agent" | One free-text complaint is enough to start the run; missing details are asked for or inferred | **Partial** | The frontend requires reporter name, email, building, room and a ≥10-character description; the API requires the same. It is a form, not a plain-language intake, though bilingual (English/Malayalam) and the description drives classification. Missing fields return `400`, not a clarification dialogue. |
| **MH-2** | "A visible plan, then step-by-step progress showing which tool was used and why" | Plan with rationale; per-tool arguments, output, duration, status | **Implemented** | `run.plan` steps with rationale; five `ToolExecution` rows with arguments/output/`duration_ms`; `ExecutionTimeline`/`AgentActivityView` render them. Live probe confirmed all five `completed`. |
| **MH-3** | "At least two real tools or APIs" | ≥2 genuine tool calls, not canned | **Implemented** | Five DB-backed tools (zone lookup, complaint search, duplicate check, technician roster, SLA) plus real Gemini and Resend HTTP clients. Live probe shows real queries against persisted data. Live provider calls unverified. |
| **MH-4** | "A confirmation step before any action that sends, pays, books, deletes or publishes" | Explicit human approval before persistence/email; default-deny | **Implemented** | UI checkbox off by default and a required confirmation; server refuses approval outside `AWAITING_APPROVAL`; email only when `send_email:true`; live probe showed no work order before approval. Approval authorization is weak (SEC-01/20) but the gate exists. |
| **MH-5** | "Safe failure: when a tool fails or the model isn't sure, the agent says so and retries, asks, or stops cleanly" | Explicit failure state, no false success, recovery path | **Implemented** | Gemini invalid output/timeout → deterministic fallback; tool exception → `FAILED` with trace + retry; email failure → `FAILED` + preserved work order + notification retry (live-proven). DB outage is untested (SEC-10). |
| **MH-6** | "A finished result the user can use straight away" | Persisted work order with number, assignee, SLA, safety notes, email status | **Implemented** | Live probe: `WO-2026-0001` persisted, `COMPLETED`, verification checks passed, `GET /work-orders/` lists it, UI shows final card. |
| **MH-7** | "In your README: the user, the task, and the time it takes by hand compared with your agent" | Root README names a real user, the task, and measured manual vs agent time | **Missing** | Root `README.md` is 8 lines: objective, "Planned technology", "Status: Initial development". No user, task, timing, setup or AI usage. This is mandatory and alone blocks compliance. |

**Must-have tally: 5 Implemented, 1 Partial, 1 Missing.** Feature-wise this is a large improvement over Revision 1 (0 implemented). Submission-wise MH-7 still fails.

---

## 2. Official guardrails

| ID | Official guardrail | Expected | Status | Evidence / gap |
| :--- | :--- | :--- | :--- | :--- |
| **G-1** | "The agent never sends, pays, deletes or publishes without the user's explicit yes" | Server-enforced approval with recorded identity | **Partial** | Server state machine + approval token guard + explicit boolean. But the token is a shared secret, `approved_by` is free text, and default local config is open; anonymous approval succeeded in the live probe. SEC-01/SEC-12/SEC-20. |
| **G-2** | "Keep API keys on the server, never in the browser" | No keys in source, bundle or `VITE_*` | **Implemented** | Backend reads env only; frontend env exposes only base URL and mock flag; secret scan found no values; built bundle contains only the localhost URL. |
| **G-3** | "Use test accounts and sample data, not anyone's real inbox, money or private files" | Fictional data, controlled inbox, no real PII | **Partial** | Fictional roster (`@campus.edu`) and tests use fake addresses; but there is no recipient allowlist, and the approval UI invites typing any address. Live demo must use the team's own inbox. SEC-06. |

---

## 3. How judges will test the live app

| ID | Judge action (official) | FixFlow expectation | Status | Gap |
| :--- | :--- | :--- | :--- | :--- |
| **J-1** | "Run the main task from your README end to end on the live app" | Public URL, working flow | **Blocked** | No deployment config, no URL, no README task description. |
| **J-2** | "Give it a variation of the task you didn't demo" | Handles new wording/locations; does not duplicate blindly | **Partial** | Backend classifies arbitrary English/Malayalam text and runs real tools, but a duplicate room produced a second work order and an inflated `duplicate_matches` count (SEC-23). |
| **J-3** | "Make one step fail ... and watch how the agent recovers" | Honest failure + recovery | **Partial** | Email failure and retry are live-proven; invalid Gemini output is mock-proven; DB outage is untested. |
| **J-4** | "Check that an irreversible action asks for confirmation first" | Visible gate, default deny | **Implemented** | Approval gate present and default-deny; live probe showed no pre-approval side effects. |

---

## 4. Submission checklist

| ID | Official item (verbatim) | Status | Evidence / gap |
| :--- | :--- | :--- | :--- |
| **S-1** | "A public GitHub repo with a README: what it does, how to run it, and how it uses AI" | **Partial** | Repository is public (best-effort); remote `github.com/fjprojects/fixflow-agent.git`. Root README fails "what it does", "how to run it" and "how it uses AI". |
| **S-2** | "A live link anyone can open (Vercel, Netlify, Render, Hugging Face Spaces or similar)" | **Missing** | No URL; no `vercel.json`/`netlify.toml`/`Dockerfile`/`Procfile`/`render.yaml` on any branch. |
| **S-3** | "A demo video of up to 3 minutes (YouTube, Google Drive or Loom)" | **Missing** | No video or link in the repository. |
| **S-4** | "Choose the 'Open innovation' track ... short description: the problem, who it's for and how AI helps" | **Unknown** | Submission-form action, not verifiable from the repo. |

---

## 5. Bonus points

| ID | Official bonus | Status | Evidence / gap |
| :--- | :--- | :--- | :--- |
| **B-1** | Memory between sessions (preferences, past results) | **Partial** | Complaints and runs persist in the database and history views read them; there is no user preference or cross-session agent memory. |
| **B-2** | The agent checks its own output before handing it over | **Implemented** | `_finalize_verification` re-reads the work order and requires provider evidence; live probe showed failed checks on failure. This is now genuine, not cosmetic. |
| **B-3** | Works in more than one language | **Implemented** | Malayalam keyword classifier + bilingual intake with a UI test; Gemini translation path untested live. |
| **B-4** | Small evaluation: 5–10 test tasks with success count | **Missing** | No evaluation dataset or accuracy report. |

---

## 6. Internal contract requirements (not judge requirements)

| ID | Requirement | Status | Evidence / gap |
| :--- | :--- | :--- | :--- |
| **C-01** | Standard error envelope for 400/403/404/409/503 | **Implemented** | `exceptions.exception_handler`; live probe returned `400 VALIDATION_ERROR`, `409 INVALID_STATE_TRANSITION`. |
| **C-02** | Contract states and transitions | **Implemented** | `AgentState` matches the contract; illegal transitions return 409. |
| **C-03** | Approval response returns the full `AgentRun` | **Implemented** | `ApproveSerializer`/`AgentRunSerializer` full payload; fixed since Revision 1. |
| **C-04** | Idempotency-Key support | **Implemented (server)** | Replay + unique constraint; client reuse still weak (SEC-03). |
| **C-05** | Explicit `send_email` boolean | **Implemented** | `BooleanField(required=True)`; live probe `400` when omitted. |
| **C-06** | Health endpoint with dependency status | **Implemented** | Returns `database`, `gemini`, `resend`. |
| **C-07** | Work-order list | **Implemented** | Paginated `results`; matches frontend. |
| **C-08** | Frontend polling stops at terminal states | **Implemented** | `ACTIVE_POLLING_STATES` excludes terminal states. |

---

## 7. Contradictions and gaps (updated)

| ID | Severity | Issue | Status vs Rev 1 |
| :--- | :--- | :--- | :--- |
| **X-01** | Critical | No live deployment or URL; "It works" (30 pts) cannot be earned. | Unchanged |
| **X-02** | Critical | Unauthenticated API: complaint list/run detail expose reporter PII. | Unchanged |
| **X-03** | High | Frontend cannot send `X-Approval-Token`; secure production config breaks the UI. | New |
| **X-04** | High | Insecure defaults (`DEBUG=true`, insecure `SECRET_KEY`, `ALLOWED_HOSTS=*`, open approvals). | New |
| **X-05** | High | Root README fails mandatory MH-7 and the submission README. | Unchanged |
| **X-06** | High | Arbitrary email recipient override; no allowlist or rate limit. | Unchanged |
| **X-07** | Medium | Duplicate detection double-counts and does not block a duplicate work order. | Improved from "fake" to "real but advisory" |
| **X-08** | Medium | UI renders a green success card on `EMAIL_DISPATCH_FAILED`. | New |
| **X-09** | Medium | No database-outage test or end-to-end handling. | Unchanged |
| **X-10** | Medium | Synchronous Gemini call can exceed the 15 s client timeout. | New |
| **X-11** | Medium | `retry-notification` exists server-side but is not used by the client. | New |
| **X-12** | Low | Client idempotency key per call → 409 instead of replay after a timeout. | Improved |
| **X-13** | Low | `extracted` (plan source / tool selection) not exposed by the serializer. | New |
| **X-14** | Low | Concurrency guarantee only tested on SQLite where row locks are no-ops. | New |
| **X-15** | Low | `backend/.env.example` starts with a stray `[TEMPLATE]` line. | New |
| **X-16** | Low | No CI, no deployment config, unpinned Python dependencies. | Unchanged |
| **X-17** | Info | No smoke-test artefacts exist; automated tests are the only evidence. | Unchanged |

---

## 8. Compliance scorecard against the official rubric

Weights are official. Scores are the QA reviewer's estimate from evidence, not a judge score.

| Criterion | Weight | Score | Rationale |
| :--- | :--- | :--- | :--- |
| **It works** | 30 | **11** | Real end-to-end HTTP flow proven locally and clean build, but no public link; criterion explicitly requires the live app. |
| **Use of AI** | 25 | **16** | Real planning, validated tool selection, canonical args, deterministic fallback, Malayalam rules; no live model run, no prompt/eval evidence. |
| **Engineering** | 20 | **14** | Real backend, migrations, 54 tests, structured errors, health, CORS, token guard; missing deploy config, CI, production defaults, root README setup. |
| **Usefulness** | 15 | **7** | Credible problem; no named user, no measured time saving, no retention evidence. |
| **Demo** | 10 | **0** | No video. |
| **Total** | **100** | **≈48** | Revision 1: ≈32. |

**Ceiling without code changes (deploy + README + video + live proofs):** ≈62–66.
**With live Gemini/Resend/Postgres evidence and the UI contradiction fixed:** ≈70+.

---

## 9. Traceability

| Official item | Implementation | Tests | Live evidence | Status |
| :--- | :--- | :--- | :--- | :--- |
| MH-1 | `ComplaintSerializer`, intake UI | API validation tests, UI test | Probe step 1 | Partial |
| MH-2 | `orchestrator._set_plan`, `ToolExecution`, timeline UI | `test_create_complaint_reaches_awaiting_approval_with_real_trace` | Probe step 2 | Implemented |
| MH-3 | `tools.py`, `clients.py` | 15 client tests + tool tests | Probe step 2 | Implemented |
| MH-4 | `views.approve`, approval UI | tests 10–11, 19–24 | Probe steps 1, 4 | Implemented |
| MH-5 | `_fail_run`, `_finalize_verification`, fallback | tests 12–18, 28–35 | Probe steps 7–8 | Implemented |
| MH-6 | `WorkOrder`, `final_result` | tests 10–13 | Probe steps 4–5 | Implemented |
| MH-7 | — | — | — | **Missing** |
| G-1 | `_check_approval_token`, state machine | tests 19–24 | Probe | Partial |
| G-2 | `settings.py` env reads | secret scan | health deps | Implemented |
| G-3 | roster/test data | `complaint_payload` fixtures | probe | Partial |
| S-2 | — | — | — | **Missing** |
| S-3 | — | — | — | **Missing** |

---

## 10. Bottom line

The code now satisfies six of seven must-haves at least partially (five fully) and does so with real tools, real persistence, an honest failure path and a real approval gate. The submission is still non-compliant because **MH-7 is mandatory and missing**, there is **no live URL**, and there is **no demo video**. Until those exist, judges cannot exercise any of the good engineering above. The estimated score is **≈48/100**, up from ≈32/100, with a realistic ceiling of 62–66 once the deployment and README work is done.
