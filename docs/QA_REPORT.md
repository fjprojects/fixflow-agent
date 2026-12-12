# FixFlow Agent — Independent QA Report (Revision 2)

**Audit date:** 2026-12-12
**Auditor:** Independent QA reviewer (QA agent), Edvinci AI Hackathon 2026 — PS-04
**Repository:** <https://github.com/fjprojects/fixflow-agent>
**Branch under test:** `qa-agent`
**Integrated commits:** backend `447ba29`, frontend `6847507`, QA merge `635142f`
**Supersedes:** Revision 1 (commit `419321a`, score ≈32/100, sign-off rejected)

---

## 1. Verdict

| Item | Result |
| :--- | :--- |
| **QA decision** | **NOT APPROVED for submission as-is** |
| **Estimated score** | **≈48 / 100** (was ≈32 / 100) |
| **Submission checklist** | 1 of 4 items satisfiable from the repository (public repo); live link, demo video, complete README missing |
| **Must-haves 1–7** | 5 Implemented, 1 Partial (MH-1), 1 Missing (MH-7) |
| **Blocking question** | Can a judge open a public URL and run the main task end to end? **No — no deployment exists.** |

This revision is materially better than Revision 1. The backend is no longer a plan: it is a working Django REST service with real persistence, a real approval gate, real verification read-backs, and 54 passing tests, and I independently exercised the full HTTP workflow against a running server. The score rise is earned by that evidence, not by documentation.

It is still not submittable because the two highest-weighted criteria ("It works", 30 points) and the submission checklist both require a **public live link**, and the repository still has none. The README also still fails mandatory must-have 7.

---

## 2. Evidence actually executed for this revision

All results below are from this workspace at merge `635142f`. Nothing here is inferred from `ARCHITECTURE.md` or `API_CONTRACT.md`.

| ID | Check | Command | Actual result |
| :--- | :--- | :--- | :--- |
| E-01 | Branch/commit state | `git branch --show-current`, `git log --oneline -4` | `qa-agent`, clean tree; `447ba29` and `6847507` both ancestors of HEAD |
| E-02 | Backend test suite | `cd backend && python manage.py test fixflow.tests` | **54 tests, OK (skipped=2)** in 1.05 s (repeat run; first run 3.85 s, same result) |
| E-03 | Which tests skipped | `test_live_integrations.py` decorators | The 2 skips are the **live Gemini** and **live Resend** tests; they require `FIXFLOW_RUN_LIVE_INTEGRATION_TESTS=1` plus real keys |
| E-04 | Frontend tests | `cd frontend && npm test` | **14 tests passed** across 3 files in 9.47 s |
| E-05 | Frontend production build | `cd frontend && npm run build` | **Built** — `index-*.js` 274.14 kB (73.73 kB gzip), CSS 29.73 kB (5.45 kB gzip) |
| E-06 | Django deployment checks | `cd backend && python manage.py check --deploy` | **7 warnings**: W002, W004, W008, W009 (insecure `SECRET_KEY`), W012, W016, W018 (`DEBUG=True`) |
| E-07 | Live end-to-end workflow | `runserver 127.0.0.1:8123` + real HTTP calls | See §3 — 13-step script, all outcomes as reported below |
| E-08 | Secret scan | regex scan for `AIza…`, `re_…`, `sk-…`, credentialed `postgres://` URLs | **No credential values found** in tracked source, docs, or env examples |
| E-09 | Live dependencies | `GET /api/v1/health/` on the local server | `{"status":"ok","dependencies":{"database":"ok","gemini":"not_configured","resend":"not_configured"}}` |
| E-10 | Deployment assets | `git ls-tree` across `main`, `frontend-agent`, `backend-agent`, `qa-agent` | **No** `vercel.json`, `netlify.toml`, `Dockerfile`, `Procfile`, `render.yaml`, `fly.toml`, or `.github/workflows` on any branch |
| E-11 | Smoke-test artefacts | repo-wide search for smoke/evidence logs | **None exist.** The only "evidence" is the automated test suite and this audit |
| E-12 | Root README | `cat README.md` | 8 lines: objective, "Planned technology", "Status: Initial development" |

Vitest reported `Test Files 3 passed (3)` and `Tests 14 passed (14)` for `serviceAndState`, `workflowUI` and `screensAndNavigation`.

---

## 3. Independent live end-to-end run (no mocks)

I started the real Django server on SQLite and drove it with HTTP requests. Gemini and Resend were genuinely unconfigured, which is exactly the honest-failure path a judge may hit.

| # | Step | Observed |
| :--- | :--- | :--- |
| 1 | `POST /complaints/` (lab water leak near electrical outlet) | `201`, run `AWAITING_APPROVAL` |
| 2 | `GET /agent-runs/{id}/` | 5 tool executions, all `completed`: `lookup_building_zone`, `search_existing_complaints`, `check_open_work_orders`, `find_on_call_technician`, `estimate_sla_priority` |
| 3 | Draft quality | priority `EMERGENCY`, SLA `30` min, technician `Marcus Vance`, no work order yet |
| 4 | `POST …/approve/` with `send_email:false` | `200 COMPLETED`; checks `work_order_persisted=True`, `sla_timer_started=True`, `email_dispatch_verified=True` (skipped) |
| 5 | `GET /work-orders/` | `count=1` |
| 6 | Second complaint, same building/room | `open_matches=1`, `search match_count=1`, **`draft.duplicate_matches=2`** (double count — see B-5) |
| 7 | `POST …/approve/` with `send_email:true`, no Resend key | `200 FAILED`, `error.code=EMAIL_DISPATCH_FAILED`, `notification_retry_available=true`, work order `WO-2026-0002` **preserved** |
| 8 | `POST …/retry-notification/` (still no key) | `200 FAILED`, **same work order number**, `email_status=failed` — no duplicate created |
| 9 | Approve again on the completed run (new key) | `409 INVALID_STATE_TRANSITION` |
| 10 | Replay approve with the original key | `200 COMPLETED`, same work order number |
| 11 | `reject` a `FAILED` run | `409` (correct — only `AWAITING_APPROVAL` can be rejected) |
| 12 | `reject` an awaiting run | `200 REJECTED`, work-order count unchanged |
| 13 | `approve` without `send_email` | `400 VALIDATION_ERROR` |
| 14 | `GET /complaints/` with no credentials | `200`, all complaints returned |

This confirms that the backend's core safety claims (approval gate, honest email failure, preserved work order, notification-only retry, idempotent replay, invalid-transition 409s) are **real at runtime**, not test-only.

It also confirms two defects a judge can see: duplicate counting is inflated, and the API is fully open without credentials.

---

## 4. What is genuinely fixed since the 32/100 review

| Revision-1 problem | Status now | Evidence |
| :--- | :--- | :--- |
| No backend at all; simulation only | **Fixed** | Django app with models, migrations, views, orchestrator; E-02, E-07 |
| Verification hard-coded green, including "no PostgreSQL write" | **Fixed** | `_finalize_verification` re-reads the work order from the DB and requires a provider message id; E-07 step 4 |
| Email failure reported as success | **Fixed** | E-07 step 7: `FAILED` + `EMAIL_DISPATCH_FAILED`, partial summary, retry hint |
| No notification-only recovery | **Fixed** | `retry_notification()` reuses the persisted work order and the same Resend idempotency key; E-07 step 8; tests 13–17 |
| Approval had no server-side guard | **Partially fixed** | `_check_approval_token`; production with `DEBUG=false` and no token refuses (403); tests 19–20. Remaining gaps B-2/B-3 |
| Idempotency generated per request, server did nothing | **Mostly fixed** | `IdempotencyRecord` with unique `(run, endpoint, key)`; replay returns the stored snapshot; E-07 step 10. Client still fails to reuse keys (B-6) |
| Fake duplicate check (`open_matches: 0`) | **Detection fixed, prevention missing** | Real DB queries; E-07 step 6. Counts double, and duplicates are not blocked (B-5) |
| Gemini output trusted | **Fixed for tool use** | Allowlist validation, canonical server-side arguments, schema validation, deterministic fallback; tests 28–34 |
| Secrets in browser | **Fixed** | Server-only env vars; E-08; frontend `.env.example` has only `VITE_API_BASE_URL` / `VITE_USE_MOCK_API` |
| Undefined DB/email failure semantics | **Mostly fixed** | `FAILED` + structured `error.details`, retry availability, preserved work order; DB outage still unhandled end to end (B-7) |
| No duplicate-safe concurrency story | **Partial** | Row lock + in-transaction re-check; concurrency test exists, but only on SQLite (B-4) |

---

## 5. Remaining critical blockers

### B-1 — No live deployment of any kind (Critical, blocks 30 points + submission)
No URL in any README, no hosting config on any branch (E-10), no evidence the app has ever run outside localhost. The official "It works" criterion is explicit: *"The app is live at a public link and the AI feature runs end to end. Judges will use it, not just read about it."* A judge opening the submission finds nothing to open. Additionally, the frontend and backend must be deployed together with `VITE_API_BASE_URL` pointing at the backend, and CORS/`ALLOWED_HOSTS` set for the deployed origins.

### B-2 — The frontend cannot send `X-Approval-Token` (Critical for any `DEBUG=false` deployment)
`_check_approval_token` requires the header whenever `APPROVAL_API_TOKEN` is set, and refuses all approval actions when `DEBUG=false` without a token. No frontend file references `X-Approval-Token` (verified by grep across `frontend/src`). Consequence: the only deployment that keeps the approval flow working is `DJANGO_DEBUG=true` with open approvals — i.e. an unauthenticated public write API that can create work orders and send email. The team must choose and document one:
- add an operator token path (in-memory prompt, never `VITE_*`/localStorage), **or**
- put the whole app behind an authenticated demo gate and keep approvals open only inside it.

### B-3 — No authentication or object-level authorization (Critical)
`DEFAULT_PERMISSION_CLASSES = AllowAny`, `DEFAULT_AUTHENTICATION_CLASSES = []`. E-07 step 14 returned every complaint to an anonymous caller. `GET /agent-runs/{uuid}` returns reporter name, email, description and full trace; `GET /complaints/` lists all complaints. UUIDs are unguessable but the list endpoint removes that protection entirely. `approved_by` / `rejected_by` are free text, so the audit record is repudiation-prone. This weakens guardrail G-1 ("the user's explicit yes"): the shared token is a deployment secret, not a user identity.

### B-4 — Live integrations and PostgreSQL concurrency are unproven (Critical for claims)
Health reported `gemini: not_configured`, `resend: not_configured`; the two live tests skipped (E-03). No migration has been run against Supabase/Postgres. The concurrency test (`test_concurrency.py`) documents that **SQLite has no row locks**, so `select_for_update` is a no-op there; it only stages the post-commit window. The single-work-order guarantee must be demonstrated on PostgreSQL before it can be claimed.

### B-5 — Duplicate handling is advisory, inflated, and does not prevent duplication
E-07 step 6: one prior incident produced `open_matches=1`, `match_count=1`, but `duplicate_matches=2`, because the count is the sum of two overlapping queries (the prior complaint and its work order). Nothing blocks a second work order for the same room; the draft only adds a note. PS-04 explicitly warns about agents that *"repeat themselves"*, and the judge variation test is designed to catch exactly this.

### B-6 — Client idempotency keys are still per-request
`approveRun(..., { idempotencyKey = generateIdempotencyKey() })` generates a new UUID on every call. The server now blocks duplicate side effects via state, so the data is safe, but a retry after a client timeout produces a **409 instead of a replay** and the UI keeps the stale `AWAITING_APPROVAL` snapshot. Generate one key when the approval card opens and reuse it across retries; add `Idempotency-Key` to `retry-notification`.

### B-7 — Database outage is still undefined end to end
`HealthView` degrades honestly (503/`database: error`), but a DB failure during complaint creation or approval surfaces as a generic 500 / `_fail_run` message. The required "Database unavailable" case has no rehearsed recovery and no test.

### B-8 — README fails mandatory must-have 7 and the submission README requirement
See §7. This alone makes the entry non-compliant regardless of code quality.

### Secondary (not blocking, but judge-visible)
- **UI contradicts honest failure:** `FinalResultCard.jsx` renders an emerald "Work Order Finalized" card whenever `final_result` exists, and the backend sets `final_result` on `EMAIL_DISPATCH_FAILED`. A partial failure will look like success on screen.
- **Synchronous create vs client timeout:** complaint creation runs Gemini (15 s timeout, 1 retry) + tools inside the request, while the client aborts at 15 s → `408` on slow model responses.
- **No `retry-notification` UI/service call:** only generic `/retry/` is wired; the label is misleading and it sends no approval token.
- **Arbitrary email recipient:** `overrides.assigned_to_email` is any valid email, editable in the UI, with no campus-domain allowlist and no rate limit.
- **Security hardening defaults:** `DEBUG=True`, `ALLOWED_HOSTS=["*"]`, insecure fallback `SECRET_KEY`, no HTTPS/HSTS/cookie flags (E-06).
- **Prompt-injection content path:** tool use is contained, but LLM-authored `summary_title` / `safety_notes` / `action_items` reach the work order and email subject/body.
- **`extracted` not exposed:** `AgentRunSerializer` omits it, so `plan_source` / `tool_selection` evidence is not visible to the UI or judges.

---

## 6. Live integration audit (asked explicitly)

| Question | Answer | Basis |
| :--- | :--- | :--- |
| Has Gemini been tested with a real API key? | **No evidence.** | Health `gemini: not_configured`; live test skipped; no `.env`; no captured real response |
| Has Resend delivered an actual test email? | **No evidence.** | Health `resend: not_configured`; live test skipped by design; E-07 produced an honest failure instead |
| Has Supabase PostgreSQL been connected successfully? | **No evidence.** | No `DATABASE_URL`, no `.env`, no Postgres run, no migration output against Supabase |
| Have PostgreSQL concurrent approvals been tested? | **No.** | Only SQLite; the test's own docstring states row locks cannot be exercised there |

These are not criticisms of the code — the clients are written correctly and the tests are honest about being mocked. They are unverified claims that must not appear in a submission README as if they were live.

---

## 7. Exact requirements preventing approval

Quoted verbatim from the official PS-04 page (<https://www.edvinci.com/hackathons/edvinci-ai-hackathon-2026/problems/4>, retrieved 2026-12-12).

**Must-have 7 (the only README item that is a *must-have*):**

> "In your README: the user, the task, and the time it takes by hand compared with your agent"

**Submission checklist (separate from the must-haves):**

> "A public GitHub repo with a README: what it does, how to run it, and how it uses AI"
> "A live link anyone can open (Vercel, Netlify, Render, Hugging Face Spaces or similar)"
> "A demo video of up to 3 minutes (YouTube, Google Drive or Loom)"
> "Choose the 'Open innovation' track when you submit, with a short description: the problem, who it's for and how AI helps"

**Judging criterion that makes the missing link fatal (30 points):**

> "The app is live at a public link and the AI feature runs end to end. Judges will use it, not just read about it."

**Engineering criterion (20 points) also requires the README:**

> "Readable code, a README with setup steps, and a commit history that shows how you built it."

Classification, to avoid over-quoting MH-7:

| Item | Mandatory under | Current state |
| :--- | :--- | :--- |
| Named real user + task | MH-7 (must-have) | **Missing** |
| Manual vs agent time comparison | MH-7 (must-have) | **Missing** |
| What it does | Submission checklist | **Missing** (one vague sentence) |
| How to run it (setup) | Submission checklist + Engineering rubric | **Missing** at root (only `backend/README.md`) |
| How it uses AI | Submission checklist + "Use of AI" 25 pts | **Missing** |
| Live URL | Submission checklist + "It works" 30 pts | **Missing** |
| Demo video ≤3 min | Submission checklist + "Demo" 10 pts | **Missing** |
| Track + short description | Submission checklist | **Not verifiable from repo** |

The root `README.md` is still 8 lines and satisfies none of these.

---

## 8. Evidence the team must collect (cannot be invented by QA)

1. **Named real user and role**, with permission to describe them and their task.
2. **Manual timing**: one named person performing the task by hand, method + stopwatch result, ideally 3 runs.
3. **Agent timing**: same task through the deployed agent, 3 runs, median reported.
4. **Live frontend URL** and **live API base URL**, with `DJANGO_DEBUG=false`, a real `DJANGO_SECRET_KEY`, `ALLOWED_HOSTS`, `CORS_ALLOWED_ORIGINS`, and either `APPROVAL_API_TOKEN` + a client that can send it, or a documented gated demo.
5. **Gemini**: one captured real plan (run id + accepted category/priority) with `GEMINI_API_KEY` set, plus one captured invalid-output fallback.
6. **Resend**: one real delivery to the team's own test inbox, with the returned provider message id and the visible work order `email_status=sent`.
7. **Supabase**: `DATABASE_URL` set, migrations applied, health `database: ok`, and a screenshot/record of the persisted work order.
8. **PostgreSQL concurrency**: two overlapping approvals against Supabase, one 200 + one 409, exactly one work order, exactly one email.
9. **Demo video** ≤3 min showing problem → plan → tools → approval → result, including one failure and recovery.
10. **README rewrite** covering all of §7, ideally on `main`.
11. **Screenshots** of the approval gate, verification panel, and a partial-failure state (after fixing the `FinalResultCard` contradiction in §5).
12. **Rejection + retry** evidence in the deployed app (already proven locally, but judges test the live app).

---

## 9. Recommended work before submission (priority order)

1. Deploy: frontend + backend + Supabase; publish the URL in the README; set production env vars.
2. Rewrite root `README.md` (MH-7 + submission README + setup + AI usage + limitations).
3. Resolve B-2: approval token path in the client, or an authenticated demo gate.
4. Record the demo video on the deployed app.
5. Fix the partial-failure UI (B-8) so a `FAILED` partial run never shows a green success card.
6. Generate and persist one idempotency key per approval intent; wire `retry-notification`.
7. Add a duplicate guard (require an explicit override reason and reference the matched work order).
8. Run the Postgres concurrency and live Gemini/Resend tests; capture the outputs.
9. Raise the create-complaint client timeout (or make planning asynchronous).
10. Add a campus-domain recipient allowlist and basic rate limiting.

---

## 10. Score estimate

Weights are the official ones. Scores are the QA reviewer's estimate from evidence, **not a judge score**, and assume the submission as it stands today.

| Criterion | Weight | Score | Evidence-based rationale |
| :--- | :--- | :--- | :--- |
| It works | 30 | **11** | Real end-to-end HTTP workflow proven locally (E-07) and builds cleanly (E-05); but **no live link**, so the 30-point criterion cannot be met as written, and no external service is live |
| Use of AI | 25 | **16** | Genuine model planning with strict validation, allowlisted tool selection, canonical arguments, deterministic fallback, Malayalam rules; no live Gemini run, no evaluation of prompt quality |
| Engineering | 20 | **14** | Real backend, migrations, 54 tests, structured errors, health, CORS, token guard, concurrency test; missing deployment config, CI, production defaults, and root README setup (Engineering requires the README) |
| Usefulness | 15 | **7** | Credible recurring problem and a real workflow; no named user, no measured time saving, no evidence anyone would return |
| Demo | 10 | **0** | No video exists |
| **Total** | **100** | **≈48** | Revision 1 was ≈32 |

Ceiling if §8 items 1–4, 9–10 are done without further code changes: **≈62–66**. With live Gemini/Resend/Postgres evidence and the UI contradiction fixed: **≈70+**.

---

## 11. Limitations of this audit

- Audited `qa-agent` only; `main` contains none of this work, so the submission branch is still undecided.
- Live E2E used SQLite; no PostgreSQL instance was available.
- Gemini, Resend and Supabase were never exercised with credentials.
- No browser/visual review, screenshots or video review were performed; UI conclusions come from source and tests.
- The judge experience on a deployed URL is unknown and could differ from localhost (CORS, timeouts, cold starts).
- I did not modify application source. Documentation only.

---

## 12. Sign-off

**QA decision: NOT APPROVED.**

The engineering trajectory is strong and the backend finally matches most of the architecture claims. Approval is withheld for reasons that no amount of testing can fix inside the repo: there is no live deployment, no demo video, and the root README still breaks mandatory must-have 7. Fix those, prove the three live integrations, and resolve the approval-token/insecure-default choice; the project would then plausibly clear the submission bar at roughly 62–66/100.
