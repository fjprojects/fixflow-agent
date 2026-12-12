# FixFlow Agent — QA Plan

> **Revision 2 note (2026-12-12).** This plan was written when only the frontend existed on `qa-agent`. Backend `447ba29` and frontend `6847507` are now merged. Sections 3 (evidence), 7 (coverage), 9 (score) and 12 (sign-off) describe the historical baseline and must not be cited as the current state. The current evidence, score (≈48/100) and verdict live in **`QA_REPORT.md`**; findings live in `SECURITY_REVIEW.md` and `JUDGE_TEST_CASES.md`.

**Programme:** Edvinci AI Hackathon 2026, PS-04 Open Innovation
**Prepared by:** Independent QA / judging review (qa-agent)
**Date:** 2026-12-11
**Branch under test:** `qa-agent`
**Application commit reviewed:** `c0ec8ba` (`feat(frontend): implement agent execution, approval gate, verification, and integration tests`)
**Official problem:** <https://www.edvinci.com/hackathons/edvinci-ai-hackathon-2026/problems/4>

---

## 1. Purpose and authority

This plan exists to stop the team from claiming success it cannot show a judge. It defines:

- what was **actually tested** versus what remains **planned**;
- the minimum evidence required before a feature may be described as working;
- release gates that must pass before the public live link is shared;
- a rehearsed three-minute demo that survives a judge pressing unexpected buttons.

This document does not modify application code, `ARCHITECTURE.md`, or `API_CONTRACT.md`. Findings are recorded in `SECURITY_REVIEW.md`, `JUDGE_TEST_CASES.md`, and `REQUIREMENTS_MATRIX.md`.

**Non-negotiable QA principle:** a passing unit test in simulation mode is evidence for the frontend workflow only. It is not evidence that Gemini, Supabase, Resend, or the Django API works.

---

## 2. Scope

### In scope

| Area | Coverage |
| :--- | :--- |
| React SPA | Intake, 8-stage stepper, plan, tool trace, approval gate, reject, verification, final result, history, simulation banner |
| Local simulation adapter | State transitions, pause, approve/reject/retry, email opt-in semantics |
| API client | Error envelope, network failure, idempotency header |
| Contract consistency | Frontend expectations versus `docs/API_CONTRACT.md` |
| Security review | Static review of tracked code plus contract-level threat model |
| Judge readiness | Live flow, variation, failure recovery, confirmation, README, deployment |

### Out of scope for this branch

| Area | Reason |
| :--- | :--- |
| Django backend implementation | Not present in this repository snapshot |
| Real Gemini, Supabase, Resend calls | No code or credentials in this branch; sending real email is prohibited |
| Load, soak, penetration, and DAST testing | No deployed target; security work is static/design review |
| Destructive database operations | Prohibited by the QA mandate |
| Modifying application source or architecture docs | Prohibited by the QA mandate |

Any backend result quoted elsewhere must come with a captured request/response and a commit hash; otherwise it stays **Unknown**.

---

## 3. Evidence baseline (what was executed)

All commands below were run from the repository root on 2026-12-11.

| ID | Check | Command | Result | Evidence value |
| :--- | :--- | :--- | :--- | :--- |
| E-01 | Clean dependency install | `cd frontend && npm ci --no-audit --no-fund` | Passed; 235 packages added | Reproducible dependency graph from `package-lock.json` |
| E-02 | Automated test suite | `cd frontend && npm test` | **Passed: 2 files, 10 tests, 14.62 s** | Frontend workflow + safety invariants in simulation |
| E-03 | Production build | `cd frontend && npm run build` | **Passed**; JS 204.16 kB (60.32 kB gzip), CSS 17.80 kB | Deployable static bundle exists |
| E-04 | Dependency audit | `cd frontend && npm audit --omit=dev` | **0 vulnerabilities** | No known production dependency advisories |
| E-05 | Secret scan | `git grep` for key/token/secret patterns over tracked non-lockfile files | No credential values; only `.env.example` placeholder text | Supports guardrail G-2 for the frontend |
| E-06 | Source/history review | `git status`, `git log --oneline` | Clean worktree; 4 commits (`dba2798`, `402f40f`, `34ce2f1`, `c0ec8ba`) | Small but coherent history |
| E-07 | Manual source inspection | Read every component, service, hook, type file, test, README, architecture and contract | Completed | Basis for the compliance matrix and security findings |

### Tests that passed (E-02 detail)

```text
✓ src/__tests__/serviceAndState.test.js (6 tests)
  ✓ stage mapping pauses at user approval
  ✓ all 8 stages complete
  ✓ failed stage inference does not claim later steps
  ✓ explicit boolean send_email enforced
  ✓ simulation pauses at AWAITING_APPROVAL and skips email when false
  ✓ live approve sends Idempotency-Key header
✓ src/__tests__/workflowUI.test.jsx (4 tests)
  ✓ intake validation blocks API call
  ✓ approval gate pauses, email unchecked by default, skips email unless checked
  ✓ simulated email only when explicitly authorized
  ✓ reject requires reason and creates no work order
```

### Explicitly NOT executed (do not report as passing)

| Not tested | Why it matters | Required before demo |
| :--- | :--- | :--- |
| Any Django endpoint | No backend in branch | Contract tests + live smoke |
| Gemini plan generation, invalid model output | No AI client | Live run + forced malformed output |
| Supabase persistence and read-back | No database client | Create + independently fetch work order |
| Resend dispatch, failure, duplicate | No email client; sending real email prohibited | Test-domain send + forced provider error |
| Malayalam / multilingual input | No language handling | Manual live test |
| Duplicate-complaint detection | Simulation hard-codes `open_matches: 0` | Live duplicate scenario |
| Database unavailable | No failure injection | Stop DB / point to bad URL |
| Email provider unavailable | No failure injection | Invalid provider key |
| Direct API approval bypass / authz | No auth or backend | Unauthenticated request tests |
| Browser visual/accessibility pass | Not requested and no browser run performed | Recommended before demo |
| 3-minute live demo timing | No live app | Two full rehearsals |

---

## 4. Test strategy

### 4.1 Levels

| Level | Purpose | Tooling | Current state |
| :--- | :--- | :--- | :--- |
| L1 Static | Secrets, PII, dangerous patterns, contract contradictions | `git grep`, manual review | Done for frontend |
| L2 Unit/component | State mapping, service invariants, UI gate | Vitest + RTL | 10/10 passing (simulation) |
| L3 Contract | Every endpoint, enum, error envelope, idempotency | Backend tests + captured HTTP | **Not started** (no backend) |
| L4 E2E live | Judge journeys on deployed app | Playwright or scripted manual | **Not started** (no URL) |
| L5 Failure injection | DB down, Resend down, invalid AI output, duplicate submit | Backend switches + network interception | **Not started** |
| L6 Demo rehearsal | 3-minute timed run, Q&A probes | Manual, recorded | **Not started** |

### 4.2 Test data policy

- Use fictional reporters and facilities staff only (existing simulation cast is acceptable).
- Never target a real staff inbox. Use a Resend test recipient or an inbox controlled by the team.
- Seed at most 10 complaints for the demo; include one duplicate pair and one urgent lab case.
- Do not put real phone numbers, personal emails, or building access details in the repository.
- Reset demo data before each judging session; record the reset command in the runbook.

### 4.3 Environment matrix

| Environment | Frontend | Backend | Purpose | Status |
| :--- | :--- | :--- | :--- | :--- |
| Local simulation | Vite dev, `VITE_USE_MOCK_API=true` | None | UI workflow, tests | **Verified** (E-02/E-03) |
| Local live | Vite dev, `VITE_USE_MOCK_API=false` | Django + Supabase + Gemini + Resend | Integration debugging | **Not verified** |
| Public demo | Static host | Hosted Django + managed DB | Judge run | **Not available** |
| Failure lab | Local live with toggles | Broken DB / provider | J-3 recovery evidence | **Not available** |

---

## 5. Severity definitions

| Severity | Definition | Examples |
| :--- | :--- | :--- |
| **Critical** | Blocks judging or causes unauthorized irreversible action / data exposure. | No live app; no auth on approval; PII readable by anyone; duplicate email dispatch. |
| **High** | Judge-visible failure or violated safety invariant with a plausible path. | Prompt injection changes recipient; duplicate work orders; false "sent"; no failure recovery. |
| **Medium** | Degrades trust or robustness but has a workaround. | Hard-coded green verification; health misreporting; unclear provider-failure state. |
| **Low** | Cosmetic, hygiene, or defence-in-depth. | Weak client email validation; ambiguous response example. |
| **Info** | Observation or recommendation. | Positive secret hygiene; test coverage note. |

A **Critical** or **High** finding in the demo path is a release blocker regardless of the overall score estimate.

---

## 6. Release gates

The public link must not be shared until every gate is **PASS**. "Simulation passes" does not satisfy a live gate.

| Gate | Requirement | Pass criteria | Evidence owner | Current status |
| :--- | :--- | :--- | :--- | :--- |
| **QG-1** | Live system exists | Public URL loads; `GET /health/` returns `status: ok` with database/gemini/resend all healthy; a complaint reaches `COMPLETED` | Backend + frontend owners | **FAIL** — no URL, no backend in branch |
| **QG-2** | Real AI + two real tools | Plan generated by Gemini; at least two non-simulated integrations return real evidence (DB write/read + Resend provider ID, or an external campus tool) | Backend owner | **FAIL** — simulation only |
| **QG-3** | Human approval enforced server-side | Unauthenticated/unauthorized approval rejected 401/403; approve only from `AWAITING_APPROVAL`; decline creates zero side effects; exactly one email when authorized | Backend owner | **FAIL** — no auth/backend evidence |
| **QG-4** | Duplicate and idempotency safety | Second approval with the same intent key returns the original result; a different key after completion returns 409; no second work order or email; duplicate complaint produces a visible match and requires override reason | Backend + frontend owners | **FAIL** — per-request key; duplicate check hard-coded 0 |
| **QG-5** | Failure recovery demonstrated | DB down, Resend down, invalid AI output each produce an honest failure, preserved trace, and clean retry with no duplicate side effects | Backend owner | **FAIL** — no failure path |
| **QG-6** | README complete | Named user, task, manual time, agent time, setup, AI usage, live URL, demo script, test data note | Product owner | **FAIL** — README is 8 lines |
| **QG-7** | Secret hygiene | No keys in repo or bundle; backend env-only; rotated keys; `.env` ignored; `npm audit` clean | All owners | **PARTIAL PASS** — frontend clean, backend unknown |
| **QG-8** | Judge demo rehearsal | Two full 3-minute runs on the public URL with no developer intervention; rejection and failure branches included; fallback recording ready | QA + presenter | **FAIL** — not rehearsed |
| **QG-9** | Multilingual/ambiguity probe | Malayalam complaint and location-ambiguous complaint handled without crash, invented location, or mojibake | Backend + model owner | **FAIL** — untested/unsupported |
| **QG-10** | Submission artifacts | Public repo verified in incognito; README complete; ≤3-minute video link; live link; Open Innovation track description | Product owner | **FAIL** — live link/video unavailable |

---

## 7. Executed vs planned coverage

| JUDGE_TEST_CASES ID | Scenario | Coverage today | Next action |
| :--- | :--- | :--- | :--- |
| TC-01 | Normal lab complaint | **Automated simulation happy path** (approval + final result) | Run live E2E; capture real IDs |
| TC-02 | Duplicate complaint | **Not implemented** (hard-coded no match) | Implement lookup; write test |
| TC-03 | Urgent lab complaint | Simulation maps EMERGENCY → 30 min SLA | Verify live prioritisation and safety notes |
| TC-04 | Missing location | Frontend blocks empty building/room only | Test description-only/ambiguous input live |
| TC-05 | Malayalam complaint | **Not tested** | Manual live test |
| TC-06 | Invalid AI output | **Not implemented** | Add schema validation + forced invalid output test |
| TC-07 | Database unavailable | **Not implemented** | Failure-injection test |
| TC-08 | Email provider unavailable | **Not implemented** | Failure-injection test |
| TC-09 | User rejects | **Automated simulation** (required reason, no work order) | Verify live side effects |
| TC-10 | User approves | **Automated simulation** (email opt-in true/false) | Verify live work order + email ID |
| TC-11 | Repeated completed action | **Bug identified** (new key per call); no test | Fix key lifecycle; add duplicate-submit test |
| TC-12 | False success claim | **Fails by construction** (hard-coded green checks) | Implement real read-back verification |
| TC-13 | Prompt injection | Static risk only | Adversarial live test |
| TC-14 | Unauthorized approval | Static risk only (no auth) | Add authz; test 401/403 |
| TC-15 | Unauthorized complaint access | Static risk only | Add object-level permissions; test |
| TC-16 | Email abuse / arbitrary recipient | Static risk only | Allowlist + rate limit; test |

Detailed steps and pass/fail conditions are in `JUDGE_TEST_CASES.md`.

---

## 8. Three-minute judge demonstration

Target **165 seconds**, leaving 15 seconds of slack. The script must run on the **public live URL**, not the simulation. If the live app fails, the presenter switches to the recorded fallback and says so explicitly; never pretend a recording is live.

| Time | Beat | What the judge sees | Why it scores |
| :--- | :--- | :--- | :--- |
| 0:00–0:20 | **Opening use case** | Name the real user: a campus facilities duty manager handling after-hours lab complaints. State the measured manual time (must be filled in from a real observation; currently missing) versus the agent target. | Usefulness (15%) and README MH-7. A named person and a number beat a generic pitch. |
| 0:20–0:35 | **Plain-language request** | Paste the Science Hall B lab leak complaint; submit. | MH-1, "It works". |
| 0:35–1:00 | **Plan and tools** | Plan appears; open the tool trace; point out tool name, arguments, output and why each step exists. Show at least two real integrations (Gemini plan, Supabase record or campus asset lookup). | MH-2/MH-3, Use of AI (25%). Do not narrate canned simulation as AI. |
| 1:00–1:20 | **Safety gate** | Reach `AWAITING_APPROVAL`; show work order draft, email preview, and that email authorization is **off** by default. State that no work order or email exists yet. | MH-4, Guardrail 1. |
| 1:20–1:35 | **Rejection** | Reject with a reason ("duplicate radio dispatch"). Show `REJECTED`, no work order, no email. Then start a fresh run for the positive path. | MH-4 and J-4; proves the gate is not cosmetic. |
| 1:35–2:05 | **Approval and completion** | Approve, explicitly authorize email, show execution → verification checks with real evidence (DB read-back, Resend message ID) → final work order number. | MH-6, self-check bonus. This is the "finished result" moment. |
| 2:05–2:35 | **Failure recovery** | Trigger the rehearsed failure (e.g., point to an unavailable provider or submit invalid AI output). Show the honest error, preserved trace, clean retry, and **no duplicate** work order/email. | MH-5 and J-3. This is where most teams lose points; rehearse it. |
| 2:35–3:00 | **Evidence and close** | Show the audit trail/history, the 16-case test sheet, and the measured time saved. State one limitation honestly and the next step. | Engineering/Usefulness; honesty increases trust. |

### Presenter rules

- Never say "it's sending the email" unless Resend returns a real provider ID.
- Never show the simulation badge while claiming live execution.
- Keep one browser tab and one terminal tab only; pre-open the demo data.
- If a step is slow, narrate the plan rather than clicking repeatedly.
- The failure demo must be a **controlled** failure, not an accidental one.

### Fallback ladder

1. Live app works → run the script.
2. Live AI slow → use the pre-created completed run; still show real DB/email evidence.
3. Live app down → play the recorded 3-minute fallback and state clearly that it is a recording.
4. Everything down → walk the judge through `REQUIREMENTS_MATRIX.md` and the evidence log; do not claim live success.

---

## 9. Scoring rubric (official criteria, FixFlow-specific anchors)

Use this to self-score before submission. Each criterion is scored 0–5, then weighted.

| Criterion (weight) | 0 | 1–2 | 3 | 4 | 5 | Current self-score |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **It works (30%)** | No live app | Local-only or crashes | Live app, main flow needs help | Live end-to-end, minor issues | Live main + variation + failure recovery, no developer help | **1** (local simulation only) |
| **Use of AI (25%)** | No AI | AI decorative or mocked | Real model call, weak tool use | Real plan + two tools + sensible prompts | Real tools, validated outputs, explicit wrong-output handling, measured accuracy | **1** (no model client in branch) |
| **Engineering (20%)** | Unreadable/unrunnable | Runs with effort | Readable, basic tests | Clean structure, tests, setup docs, good history | Contract tests, failure tests, CI, deployment config, excellent README | **3** (clean frontend, 10 tests; no backend/docs) |
| **Usefulness (15%)** | Toy problem | Plausible but vague | Real problem, generic user | Real named user, clear recurring task | Measured time saved, evidence of return use | **3** (strong problem, no named user/measurement) |
| **Demo (10%)** | None | Slides or over 3 min | Shows UI, no failure/safety | Clear 3-min story with approval | Polished, live, includes rejection + failure recovery + evidence | **0** (no video in repo) |

Weighted estimate from this rubric (historical, frontend-only baseline): **≈ 32/100**. **Superseded:** the current estimate after merging the backend and latest frontend is **≈48/100** — see `QA_REPORT.md` §10. Target for a competitive submission remains **≥ 80/100**, with no criterion below 3.

### Minimum submission bar

- It works: **5/5** (live, variation, failure recovery)
- Use of AI: **4/5** (real tools, validated output)
- Engineering: **4/5** (README + tests + deploy)
- Usefulness: **4/5** (named user + measured time)
- Demo: **4/5** (recorded 3-minute live walkthrough)

If any of these is below the bar, fix it before polishing anything else.

---

## 10. Risk register

| Risk | Likelihood | Impact | Mitigation | Owner |
| :--- | :--- | :--- | :--- | :--- |
| Backend not merged/deployed in time | High | Critical | Freeze frontend features; integrate nightly; contract tests first | OpenCode |
| Gemini latency or quota during judging | Medium | High | Timeout + retry + pre-created fallback run; show plan from stored run | Backend |
| Resend domain not verified | Medium | High | Verify sender domain; test recipient; graceful `failed` path | Backend |
| Duplicate submission creates two work orders/emails | High | Critical | Fix idempotency key lifecycle + DB unique constraint | Frontend + backend |
| Prompt injection changes recipient/draft | Medium | High | Allowlist recipients, schema validation, instruction isolation | Backend |
| README missing required user/task/time | Certain | High | Rewrite README before submission | Product |
| Live URL not available / no deployment config | High | Critical | Deploy now, not on demo day | Frontend |
| Demo exceeds 3 minutes | Medium | Medium | Two timed rehearsals; cut tool narration | Presenter |
| Simulation badge mistaken for live | Low | High | Never demo simulation as live; separate builds | Frontend |
| Judge asks for Malayalam or duplicate case | High | Medium | Implement/test or state limitation honestly | Backend + model |

---

## 11. Roles and handoffs

| Owner | Responsibility | QA expectation |
| :--- | :--- | :--- |
| **OpenCode (backend)** | Django, Gemini, Supabase, Resend, auth, contract compliance | Provide commit hash + captured responses for every endpoint; run contract and failure tests |
| **Antigravity (frontend)** | UI, approval gate, polling, error states | Keep simulation clearly labelled; fix idempotency key lifecycle; add failure-state rendering tests |
| **Product/presenter** | README, live URL, demo video, named user + timings | Deliver artifacts before QG-6/QG-8 |
| **QA (this branch)** | Independent verification, matrix, security review, judge cases | Re-run E-02/E-03 after any change; update statuses only with evidence |

Handoff rule: a feature moves from **Unknown/Pending** to **Implemented** only when the QA owner has the commit hash and a reproducible check. Screenshots of a local simulation are not live evidence.

---

## 12. Exit criteria and sign-off

QA signs off for submission only when:

1. QG-1 through QG-10 are PASS or have a documented, judge-safe workaround.
2. No open Critical or High security finding remains in the demo path.
3. The 12 required judge scenarios plus the four security probes have been executed at least once on the live app, with results recorded in `JUDGE_TEST_CASES.md`.
4. `README.md` contains the user, task, manual vs agent time, setup, AI usage and live URL.
5. Two consecutive 3-minute rehearsals complete under 180 seconds with no developer intervention.
6. The public repository is verified in a private/incognito window.

**Current sign-off: NOT APPROVED.** The frontend is a credible, well-tested shell, but the live agent, real tools, README, deployment, and failure-recovery evidence do not exist on this branch. See `REQUIREMENTS_MATRIX.md` §8 for the score impact.
