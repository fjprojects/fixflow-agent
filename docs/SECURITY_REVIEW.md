# FixFlow Agent — Security Review (Revision 2)

**Review date:** 2026-12-12
**Scope:** `qa-agent` at merge `635142f` — backend `447ba29`, frontend `6847507`
**Reviewer:** Independent QA (qa-agent)
**Supersedes:** Revision 1 (commit `419321a`)

---

## 1. Executive summary

Revision 1 found a frontend-only application with no server enforcement, no authentication and hard-coded green verification. Revision 2 reviews a real backend and finds that most of the *integrity* problems are genuinely fixed:

- verification now re-reads the database and requires a provider message id;
- email failure is reported honestly and preserves the work order;
- notification-only retry exists and does not recreate the work order;
- approval state is re-checked after a row lock, and idempotency is stored server-side;
- Gemini can select tools only from an allowlist and **never supplies arguments**;
- API keys are server-side only;
- approval endpoints refuse to be silently open in production.

The remaining risk has moved from *fabrication* to *deployment and access control*: the API is unauthenticated by default, complaint PII is readable by anyone, the email recipient remains freely overridable, and the frontend cannot send the approval token that production requires. Those are the findings that should block a public deployment.

**Overall posture:** materially improved, still **not safe to expose publicly as configured**.

---

## 2. Findings summary

| ID | Finding | Rev 1 | Now | Severity |
| :--- | :--- | :--- | :--- | :--- |
| SEC-01 | No authentication/authorization on approvals | Critical | **Partially fixed** | High |
| SEC-02 | Complaint PII exposed without object-level authorization | Critical | **Unchanged** | Critical |
| SEC-03 | Idempotency key per request, not per intent | High | **Mostly fixed (server); client gap** | Low |
| SEC-04 | Prompt injection can redirect email / tools | High | **Mostly fixed** | Medium |
| SEC-05 | Tool arguments and approval overrides unconstrained | High | **Fixed for tools; overrides still open** | Medium |
| SEC-06 | Email abuse via editable recipient, no limits | High | **Unchanged** | High |
| SEC-07 | Verification claims success without evidence | High | **Fixed** | — |
| SEC-08 | PII in tool traces and UI | Medium | **Unchanged** | Medium |
| SEC-09 | No rate limiting or quotas | Medium | **Unchanged** | Medium |
| SEC-10 | DB outage behaviour undefined | Medium | **Partially fixed (health only)** | Medium |
| SEC-11 | Email failure semantics contradictory | Medium | **Fixed** | — |
| SEC-12 | Audit trail weak / repudiation | Medium | **Partially fixed** | Medium |
| SEC-13 | Logging / secret handling unverifiable | Medium | **Improved; logs reviewed** | Low |
| SEC-14 | Client-side validation bypassed | Low | **Unchanged (server validates)** | Low |
| SEC-15 | CSRF/CORS/security headers undefined | Low | **Partially fixed (CORS allowlist); headers missing** | Medium |
| SEC-16 | XSS unguarded | Low | **Unchanged (low risk)** | Low |
| SEC-17 | SQL injection unproven | Unknown | **Fixed (ORM only, no raw SQL)** | — |
| SEC-18 | Supply-chain hygiene | Low | **Pass (0 npm vulns)** | Info |
| SEC-19 | Secret hygiene | Info | **Pass (no credential values)** | Info |
| SEC-20 | Frontend cannot send `X-Approval-Token` | New | **Open** | High |
| SEC-21 | Insecure production defaults (`DEBUG`, `SECRET_KEY`, `ALLOWED_HOSTS`) | New | **Open** | High |
| SEC-22 | Unauthenticated complaint creation triggers paid Gemini calls | New | **Open** | Medium |
| SEC-23 | Duplicate metric double-counts; duplicates are not blocked | New | **Open** | Medium |
| SEC-24 | Partial failure displayed as success in the UI | New | **Open** | Medium |
| SEC-25 | Silent failure of `approvals`/`email_deliveries` updates is possible | New | **Open (low likelihood)** | Low |

---

## 3. Method, scope and limitations

**Reviewed:** `backend/fixflow/{views,serializers,models,enums,exceptions,checks}.py`, `services/{orchestrator,tools,clients,roster}.py`, `config/settings.py`, all tests, and the merged frontend `services/`, `hooks/`, `types/`, and approval/result components.

**Executed checks**

| Check | Command | Result |
| :--- | :--- | :--- |
| Backend suite | `python manage.py test fixflow.tests` | 54 tests, OK (2 live skipped) |
| Frontend suite | `npm test` | 14 passed |
| Live workflow probe | real HTTP against `runserver` (SQLite) | 14 observed outcomes, see `QA_REPORT.md` §3 |
| Deployment checks | `python manage.py check --deploy` | 7 warnings (W002, W004, W008, W009, W012, W016, W018) |
| Secret scan | regex scan of tracked files | no credential values |
| Dependency audit | `npm audit --omit=dev` | 0 vulnerabilities |

**Not performed:** no penetration test, no load test, no fuzzing, no Postgres deployment, no real Gemini/Resend calls, no browser-based XSS/CSRF testing, no dependency audit of Python packages. Findings are from source review and the executed checks above.

**Severity scale:** Critical = exploitable now with real impact (data exposure, unauthorized irreversible action); High = exploitable under a plausible deployment; Medium = requires a mistake or specific conditions; Low = defense-in-depth.

---

## 4. Threat model

**Assets:** reporter PII, work orders (physical safety relevance), Resend/Gemini credentials, the technician email channel, audit integrity, provider quota.

**Actors:** anonymous internet user; malicious reporter (prompt injection); careless operator (wrong recipient); attacker with a leaked approval token; the LLM itself as an untrusted component.

**Trust boundaries:** browser → API (unauthenticated); API → Gemini (server-held key); API → Resend (server-held key); API → PostgreSQL; approval decision (human) → irreversible action.

**Core invariant:** no work order, email, or claim of success without an explicit, recorded human approval, and every success claim backed by a read-back.

---

## 5. Findings

### SEC-01 — Approval authorization is a shared secret, not an identity (High; was Critical)

**Evidence.** `_check_approval_token` (`views.py`) compares `X-Approval-Token` with `hmac.compare_digest` when `APPROVAL_API_TOKEN` is set, and raises `ApiForbidden` when `DEBUG=false` without a token. Tests 19–20 pass.

**Residual risk.** One static token for approve, reject and retry-notification; no user identity, role, or per-run authorization. `approved_by` / `rejected_by` are caller-supplied strings (`serializers.py`), so the audit trail is spoofable by anyone holding the token. In the default demo configuration (`DEBUG=true`, no token) approvals are fully open — confirmed by the live probe, where an anonymous client approved a run.

**Remediation.** Prefer real auth (session/SSO or signed operator tokens) with a derived identity; at minimum bind the token to a named operator and record a server-side actor id rather than trusting the request body. Never deploy with open approvals.

---

### SEC-02 — Complaint PII readable without authorization (Critical; unchanged)

**Evidence.** `REST_FRAMEWORK.DEFAULT_PERMISSION_CLASSES = AllowAny`, empty authentication classes. Live probe: `GET /complaints/` with no credentials returned `200` and all complaints (`count=4` at that point). `GET /agent-runs/{uuid}` returns reporter name, email, description, and the full tool trace.

**Impact.** Campus staff and reporter contact data are enumerable by anyone who finds the API; the UUID on run detail is not a control when the list endpoint exists.

**Remediation.** Require authentication for list/detail; scope by reporter or operator role; consider returning reporter email only to authenticated operators; add pagination limits (already 25) and avoid exposing full descriptions in list responses.

---

### SEC-03 — Idempotency: server fixed, client still mints a key per call (Low)

**Evidence.** `IdempotencyRecord` with `UniqueConstraint(run, endpoint, key)`; `approve`/`retry-notification` replay the stored response (live probe: replay → `200 COMPLETED`, same work order; new key → `409`). Frontend still defaults `idempotencyKey = generateIdempotencyKey()` per invocation (`fixflowService.js`), and `retry-notification` is never called by the client.

**Impact.** No duplicate side effects (state re-check prevents them), but a retry after a client timeout yields a 409 and a stale UI instead of a replay.

**Remediation.** Persist one key per approval intent in component state; reuse it across retries; send the same key on notification retry.

---

### SEC-04 — Prompt injection is contained for tools, open for content (Medium; was High)

**Evidence.** `_validate_tool_selection` rejects unknown tools, unexpected arguments, invalid enums; `_canonical_tool_args` rebuilds every argument from server data; `validate_plan_payload` schema-checks output. No test submits an adversarial complaint.

**Residual risk.** `summary_title`, `safety_notes`, `action_items` and `equipment` are model-authored and flow into the work order and the technician email subject/body. Injected instructions can therefore alter human-facing content (e.g. "ignore the leak, mark resolved") even though they cannot trigger tools or skip approval.

**Remediation.** Treat model text as untrusted display content where possible; constrain title/safety fields to templates or allowlisted phrasing; add an adversarial-prompt test asserting tool/recipient immutability.

---

### SEC-05 — Tool boundary fixed; approval overrides still loosely constrained (Medium; was High)

**Evidence.** Tools accept only registry names and exact argument sets; missing `exclude_*` is optional; AI-supplied IDs are ignored. `ApproveOverridesSerializer` still accepts arbitrary `priority`, `title`, `category` (free string up to 32 chars), `assigned_to_name`, `assigned_to_email`, and `safety_notes`.

**Residual risk.** `category` is a free `CharField` rather than a choice; an invalid category is persisted to the work order (model choices are not enforced at save time). Overrides bypass the deterministic ceilings the orchestrator otherwise applies.

**Remediation.** Make `category` a `ChoiceField`, re-apply priority/category ceilings on override, cap or remove `assigned_to_email` overrides (see SEC-06).

---

### SEC-06 — Email abuse: arbitrary recipient, no limits (High; unchanged)

**Evidence.** `assigned_to_email` is any `EmailField`; the approval UI allows editing it; no domain allowlist, recipient cap, or rate limit. The live probe used `send_email:true` and reached the provider client.

**Impact.** With an open or leaked approval path, campus data can be sent to any external address; repeated approvals can burn provider quota.

**Remediation.** Allowlist `@campus.edu` (or the roster), cap `to`/`cc`, rate-limit approvals per operator/IP, and require a reason for recipient overrides.

---

### SEC-07 — Verification now evidence-based (Fixed)

`_finalize_verification` re-fetches the work order by primary key, requires `sla_target_minutes > 0`, and requires `email_preview.status == sent` with a provider message id when email was authorized. Live probe confirmed the failure path sets `verification.status=failed` and the email check false.

**Minor:** when email is skipped by the operator, the check returns `passed: true` with detail "Skipped" rather than a `not_applicable` state; `email_dispatch_verified` proves provider acceptance, not inbox delivery. Consider renaming to `email_accepted_by_provider`.

---

### SEC-08 — PII in tool traces and UI (Medium)

Tool outputs persist `reporter_email` inside `search_existing_complaints` results, and the full trace is rendered in the UI. Combined with SEC-02 this widens exposure. Minimize or mask emails in tool outputs; show them only to authorized operators.

---

### SEC-09 — No rate limiting or quotas (Medium)

No throttling on complaint creation, approval, retry, or health. Each complaint can trigger a paid Gemini call and each approval a Resend call. Add DRF throttling and a per-run cap on retries.

---

### SEC-10 — Database outage handling partially defined (Medium)

`HealthView` reports degraded correctly. The write paths were not exercised with a dead database; `_fail_run` swallows a persistence failure (`except Exception`) to avoid masking the original error, which can leave a run in a non-terminal state if the DB is flaky. Add an outage test and a documented recovery/runbook.

---

### SEC-11 — Email failure semantics fixed (Fixed)

Live probe: `FAILED` + `EMAIL_DISPATCH_FAILED`, `final_result` describes the partial outcome, work order preserved, `notification_retry_available=true`, retry reuses the same work order and the same Resend idempotency key. This is honest and well designed.

**Note:** SEC-24 (UI) currently undermines the honesty at the presentation layer.

---

### SEC-12 — Audit identity still caller-supplied (Medium)

`Approval` rows record `decided_by` from the request body. With a shared token and no auth, a caller can attribute a decision to anyone. Derive identity server-side.

---

### SEC-13 — Logging reviewed: no secrets or emails in log lines (Low)

`JsonFormatter` emits structured JSON. Reviewed log calls: run ids, tool names, durations, provider-id presence (boolean), exception class names. No API keys, no email addresses, no complaint text. Residual: `_fail_run` stores `str(exc)` (truncated to 500) in `run.error.message`, which is returned by the API and could include provider response text. Keep provider error text out of client-visible errors or map it to stable codes.

---

### SEC-14 — Server validates despite client gaps (Low)

The frontend `noValidate`/light checks are not a security control; DRF serializers enforce types, lengths, choices and email format. No action required beyond UX.

---

### SEC-15 — CORS fixed, HTTP hardening missing (Medium)

`CORS_ALLOWED_ORIGINS` defaults to localhost and `CORS_ALLOW_HEADERS` includes `x-approval-token` and `idempotency-key`. But `check --deploy` reports missing `XFrameOptionsMiddleware`, HSTS, SSL redirect, secure session/CSRF cookies, and `DEBUG=True` (E-06). Set `SECURE_*`, `CSRF_COOKIE_SECURE`, `SESSION_COOKIE_SECURE`, and enable the clickjacking middleware for the deployed build.

---

### SEC-16 — XSS risk low (Low)

React escapes interpolated strings; no `dangerouslySetInnerHTML` found. Model-authored text is rendered as text. Keep it that way; do not add HTML rendering of `safety_notes`.

---

### SEC-17 — SQL injection no longer a concern (Fixed)

All data access goes through the Django ORM with parameter binding; the only raw SQL is `SELECT 1` in the health check with no interpolation. `search_existing_complaints` filters via `iexact`. No user input reaches a raw query.

---

### SEC-18 — Supply chain: frontend clean (Info)

`npm audit --omit=dev` → **0 vulnerabilities**. Python dependencies are unpinned ranges (`Django>=5.2,<6.1`, `requests>=2.32`), so builds are not reproducible and a future release could introduce a regression; pin with a lock file for the submission.

---

### SEC-19 — Secret hygiene passes (Info)

No credential values in tracked source, docs, or env examples (regex scan for Gemini/Resend/OpenAI-style keys and credentialed database URLs). `backend/.env.example` contains only placeholders. `.env` and `db.sqlite3` are gitignored. Note: `backend/.env.example` begins with a stray `[TEMPLATE]` line — harmless to python-dotenv (verified: it is ignored), but remove it to avoid confusing operators.

---

### SEC-20 — Frontend cannot send `X-Approval-Token` (High; new)

**Evidence.** No `X-Approval-Token` reference anywhere in `frontend/src`; `apiClient.js` sends only `Accept`, `Content-Type`, `Idempotency-Key`.

**Impact.** `DJANGO_DEBUG=false` + `APPROVAL_API_TOKEN` (the secure configuration) makes every approve/reject/retry return `403`, so the only working public configuration is the insecure open one. This converts a security feature into a deployment trap.

**Remediation.** Add an in-memory operator token entry (never `VITE_*`, never localStorage), attach it to mutating calls, and surface a clear 403 message. Alternatively gate the entire demo behind authentication and keep approvals open only inside it — but document the choice.

---

### SEC-21 — Insecure production defaults (High; new)

**Evidence.** `settings.py`: `DEBUG` defaults to true, `SECRET_KEY` falls back to `django-insecure-dev-only-change-me`, `ALLOWED_HOSTS` defaults to `["*"]`, and `APPROVAL_OPEN_ALLOWED` defaults to `DEBUG`. `check --deploy` warns W009 and W018.

**Impact.** A deployment that forgets one env var exposes debug pages and an open approval API; the insecure secret weakens signing/session integrity.

**Remediation.** Fail fast when `DEBUG=false` and `SECRET_KEY` is the default; refuse to start without `APPROVAL_API_TOKEN` in production; set explicit `ALLOWED_HOSTS`; add `check --deploy` to CI.

---

### SEC-22 — Unauthenticated complaint creation spends Gemini quota (Medium; new)

Anyone can `POST /complaints/`, which synchronously calls Gemini (15 s timeout, 1 retry) plus five tools. No auth, no throttle, no captcha. This is a denial-of-wallet vector once a real key is configured.

**Remediation.** Require authentication or a signed intake token for public deployments; add per-IP throttling and a daily budget alarm.

---

### SEC-23 — Duplicate metric double-counts and duplicates are allowed (Medium; new)

Live probe: one prior incident produced `open_matches=1`, `match_count=1`, `duplicate_matches=2`; a second work order was then created for the same room. The inflated number comes from summing two overlapping queries, and no override/blocking exists.

**Remediation.** De-duplicate by work-order/complaint id, present the matched work order, and require an explicit override reason before approving a duplicate.

---

### SEC-24 — UI reports partial failure as success (Medium; new)

`FinalResultCard.jsx` returns a card whenever `run.final_result` is truthy, with emerald styling and the heading "Work Order Finalized". The backend sets `final_result` on `EMAIL_DISPATCH_FAILED`. A judge will see a green success card for a failed dispatch, contradicting the honest API and undermining the strongest differentiator.

**Remediation.** Branch on `run.state === 'FAILED'` (and `email_status === 'failed'`): render an amber "partial execution" card with the persisted work order number and a "Retry notification" action; never green.

---

### SEC-25 — Post-commit updates are not transactional (Low; new)

`WorkOrder.objects.filter(pk=...).update(...)` and `EmailDelivery.objects.filter(pk=...).update(...)` run after the approval transaction. A crash between the provider call and these updates can leave a sent email recorded as `not_sent`, so a later retry could send a second email (mitigated by the Resend idempotency key `fixflow-run-{id}`, which is the correct control).

**Remediation.** Keep the per-run idempotency key (already present) and reconcile delivery state on read/retry; add a test that simulates a crash between send and update.

---

## 6. Abuse-case map (judge-probeable)

| Abuse case | Result now | Finding |
| :--- | :--- | :--- |
| Approve without credentials | Succeeds in default demo config | SEC-01 |
| Read all complaints anonymously | Succeeds | SEC-02 |
| Replay an approval | Replays safely (same key) | SEC-03 |
| Approve twice with a new key | `409`, no duplicate | SEC-03 |
| Inject instructions in a complaint | Tools/recipients contained; draft text influenced | SEC-04 |
| Fabricate a tool argument | Rejected; canonical args used | SEC-05 |
| Send work order to an external address | Succeeds via override | SEC-06 |
| Force a Resend failure | Honest `FAILED`, work order preserved | SEC-07/11 |
| Flood complaints to burn Gemini quota | Succeeds | SEC-22 |
| Duplicate the same room twice | Second work order created | SEC-23 |
| Make a run fail and check the UI | Green success card shown | SEC-24 |

---

## 7. Priority remediation

**P0 — before any public deployment**
1. SEC-20 + SEC-21: make the secure configuration usable, and fail fast on insecure defaults.
2. SEC-02: authenticate list/detail endpoints.
3. SEC-06: recipient allowlist and rate limits.
4. SEC-24: never show success for a failed run.

**P1 — before submission**
5. SEC-01/SEC-12: server-derived operator identity.
6. SEC-23: duplicate override mechanism and correct counting.
7. SEC-15: HTTPS/cookie/header hardening.
8. SEC-22: throttle intake.

**P2 — after submission**
9. SEC-04 content-path hardening and adversarial test.
10. SEC-25 delivery reconciliation; SEC-18 pinned Python dependencies.

---

## 8. Residual risk statement

If deployed today with `DEBUG=false` and a token, the app's approval flow breaks (SEC-20); if deployed with `DEBUG=true` to keep it working, it exposes an unauthenticated API that can create work orders, send email, and read all complaints (SEC-01/02/06). Neither configuration is acceptable for a public judge-facing URL without the P0 fixes. The core agent-integrity design — approval gate, canonical tool arguments, honest verification, preserved work orders, notification-only retry — is sound and should be preserved through those fixes.
