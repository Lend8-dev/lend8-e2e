<!--
SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
SPDX-FileCopyrightText: Copyright Contributors to the Lend8:E2E
SPDX-License-Identifier: Apache-2.0
-->

# Lend8:E2E - Detailed Design Document

> Wire-level construction of the Lend8 operator and broker end-to-end suite.
> Overview in `README.md`; the business framing in `BUSINESS.md`.

## 1. Scope & Context

The suite is the Lend8 vertical's **marketplace-truth plane**: it asserts what
a real operator's and broker's browser and the real BFF proxy achieve. Its
defining constraint (AGENTS.md "E2E tests - UI only") is also its architecture:

- **No direct database access** - no `psql`, no SQL, no direct writes.
- **No direct backend HTTP** (except the BFF proxy) - test state is built
  through real console/app flows or the app's own `/proxy/lend8-*` transport.
- **No bypassed authorization** - the operator and broker sessions are earned
  through each app's SSO redirect and the tenant Auth sign-in, never seeded.

**What the suite owns:** the run-scoped tenant and personas it provisions; the
console and product app journey specs; the SDUI page manifest; the shared BFF
proxy fixtures; the strict console/HTTP recorder.

**What the suite does NOT own (delegates):** the two apps (`lend8-admin/` and
`lend8-app/`), the services' operator surfaces (`*/src/admin_ui.rs`), the
platform provisioning plane (`sentin8-cli`), and the shared browser/session
mechanics (`@sentin8/e2e-engine`).

```mermaid
graph TD
    SPEC["Playwright specs"] -->|"browser, tenant origin"| ADMIN["Lend8:Admin console"]
    SPEC -->|"browser, tenant origin"| APP["Lend8 product app"]
    SPEC -->|"app BFF proxy, session cookie + CSRF"| BFF["Sentin8:BFF /proxy/lend8-*"]
    ADMIN -->|"BFF session"| BFF
    APP -->|"BFF session"| BFF
    BFF --> ACC["Lend8:Accounts"]
    BFF --> MTG["Lend8:Mortgages"]
    BFF --> OFF["Lend8:Offers"]
    BFF --> CRT["Lend8:Criteria"]
    BFF --> AMD["Lend8:Amendments"]
    BFF --> SHR["Lend8:Sharing"]
    BFF --> MSG["Lend8:Messaging"]
    SETUP["tests/global-setup.ts"] -->|"sentin8-cli + Sys/App/Auth admin APIs"| PLAT["tenant org, env, services, app instances, personas"]
    AUTH["Tenant Auth"] -->|"hosted sign-in (test bridge)"| SPEC
```

## 2. Runtime Architecture

| Element | Role |
|---|---|
| `playwright.config.ts` | One Chromium project; `globalSetup`/`globalTeardown`; base URL derived from the tenant coordinates; traces on failure. |
| `tests/global-setup.ts` | Provisions the tenant (vertical init + enroll, org, prod env, seven services enabled, console and product app instances, the staff operator and the broker persona), runs the preflight guards, writes `.tmp/test-meta.json`, warms the tenant TLS leaves. |
| `tests/global-teardown.ts` | Releases the fleet lock the guards took. |
| `fixtures/lock.ts` | `takeFleetLockWaiting`: the engine fleet lock plus stale-lock reclaim and a bounded wait for a live peer holder. |
| `fixtures/env.ts` | Every origin derived from `SENTIN8_DOMAIN` and the run's org/env coordinates through the engine; no literal hostname. |
| `fixtures/cli.ts` | `sentin8-cli` runner (engine-owned) plus the Lend8 `vertical init`/`vertical enroll` helpers, the headless device-flow sign-in and the token refresh. |
| `fixtures/state.ts` | Typed run meta (`TestMeta`) written once by global setup and read by every spec. |
| `fixtures/session.ts` | The per-app credential step (console "Staff Sign In" and product app "Sign In" → Auth test bridge `window.sentin8TestSignIn`), the signed-in `AuthSession`, and the per-service `ProxiedApi` client. |
| `fixtures/console.ts` | Hash-route navigation (`#/{service}/{page}`), the SDUI title/card paint check, labelled form filling, select choices, redirect-on-submit, refusal detection, row actions scoped to one row card. |
| `fixtures/pages.ts` | The manifest of every published page of the seven services (route, title, card). |
| `fixtures/lend8.ts` | The Lend8 record shapes and the proxied arrangement helpers (person, licence, deal, criterion, offer). |
| `fixtures/audit.ts` | The Sys audit read and bounded poll for the audit drain spec. |
| `fixtures/strict.ts` | The Playwright `test` with the session fixtures and the strict recorder; `strict.expectHttpFailure(...)` declares an expected 4xx. |
| `fixtures/testdata.ts` | Run-scoped identifiers (unique emails, places, dates) derived from the engine's persisted run id. |
| `fixtures/warmup.ts` | The on-demand TLS warm-up barrier for a fresh tenant's hosts. |
| `tests/*.spec.ts` | The journeys, grouped by surface (console, SDUI pages, contract, accounts, mortgages, criteria, offers, amendments, sharing, messaging, app, platform, refusals, tenancy). |

### Provisioning sequence (global setup)

```mermaid
sequenceDiagram
    participant S as global-setup.ts
    participant CLI as sentin8-cli
    participant SYS as Sentin8:Sys
    participant APP as Sentin8:App
    participant AUTH as Sentin8:Auth
    S->>CLI: signup + device-flow sign-in (platform operator)
    S->>CLI: vertical init + vertical enroll (7 services + 2 apps)
    S->>SYS: org create + verify barrier
    S->>SYS: env create (prod) + verify (policy sets seeded from the enrolled sets)
    S->>SYS: enable the seven lend8 services
    S->>AUTH: add operator to sentin8:env:admins
    S->>APP: list store listings, install lend8-admin and lend8-app (auth_url = tenant Auth)
    S->>SYS: auth-mode lookup (application_id of each instance)
    S->>AUTH: create staff operator and broker, join each to its instance group
    S->>S: write .tmp/test-meta.json, warm tenant TLS leaves
```

### Operator sign-in sequence

```mermaid
sequenceDiagram
    participant P as Playwright page
    participant C as Lend8:Admin console
    participant B as Sentin8:BFF
    participant A as Tenant Auth
    P->>C: open the console origin
    C->>B: GET /auth/session (no session yet)
    C-->>P: "Staff Sign In" landing
    P->>C: click Staff Sign In
    C->>B: redirect /auth/login
    B->>A: OAuth authorize
    P->>A: window.sentin8TestSignIn(email, password) (Auth test bridge)
    A->>B: OAuth callback (BFF session)
    B-->>P: back on the console origin with bff-session cookie
    P->>B: GET /auth/session -> csrf_token
```

## 3. Data Model

The suite owns no database table; its state is the run meta file and the tenant
it provisioned. The record shapes it drives are the services' admin envelopes
(`GET /v1/admin/{resource}` returns a JSON array; `GET /v1/admin/ui/{page}`
returns the SDUI page response) and the platform provisioning objects
(`org`, `env`, `app instance`, `staff user`, `group`).

The run's lifecycle state is:

```mermaid
stateDiagram-v2
    [*] --> Configured: loadConfig + assertConfig (tree .env, domain, CLI binary)
    Configured --> Guarded: assertNoBackdoor + assertSubtitles + fleet lock
    Guarded --> Enrolled: vertical init + vertical enroll
    Enrolled --> Provisioned: tenant org/env/services/app instances/personas
    Provisioned --> Warm: on-demand TLS leaves for the tenant hosts
    Warm --> Running: specs execute against the tenant
    Running --> [*]: fleet lock released at teardown
```

## 4. API Surface

The specs speak two surfaces only.

| Surface | Where it comes from | Used for |
|---|---|---|
| The apps (browser) | the tenant app origins (`{app}.{env}.{org-domain}`) | every operator and broker journey: opening a page, submitting a form, choosing a select option, reading the painted result |
| The app's BFF proxy | `{bff}.{app}.{env}.{org-domain}` `/proxy/lend8-*`, carrying the session cookie and `x-bff-csrf` | arranging a record the console forms do not own (a person row a deal references, a criterion a deal matches) and asserting what an operator or broker action produced |

Both call the same service routes the apps call. A spec never addresses a
service host directly.

## 5. Cross-Cutting Concerns

- **Tenant resolution and isolation** - every URL derives from the run's org/env
  coordinates; a foreign tenant origin, a cross-instance session and a foreign
  env read are asserted refused.
- **Authentication and authorization** - the operator's and broker's sessions
  come from each app's own SSO redirect and the tenant Auth test bridge; the
  session's scopes come from the app instance group. The refusal spec proves an
  unauthenticated read, a forged bearer, a CSRF-less mutation and a
  platform-only service through the app BFF are refused.
- **Strict recording** - every console error and every HTTP status at or above
  400 fails the test unless the journey declares the expectation
  (`strict.expectHttpFailure`), so a negative case keeps its expectation visible.
- **Secrets** - no key material, token or credential in a fixture, a log or an
  artifact; the persona passwords are test data, the certificate/private-key
  material stays in the platform.
- **TLS** - the browser trusts the platform CA (`ignoreHTTPSErrors` is the
  suite's documented posture for the fleet's on-demand leaves) and the tenant
  hosts are warmed before the first browser call.

## 6. Failure Modes & Recovery

| Failure | How the suite reports it |
|---|---|
| Tenant not provisioned / org create conflict | global setup fails loudly naming the CLI result, before any browser launches. |
| Services not built for `vertical init` | global setup names `vertical init` and the group `make build` in the error. |
| Tenant host has no TLS leaf yet (on-demand mint) | `ensureTenantWarm` retries; a host that never answers is named. |
| Console renders an SDUI error state | `expectPagePaints` fails on the renderer's failure strings (`Unknown admin UI page`, `No page definition`, `Unknown service`, `Empty response`, `Unknown widget type`, `Failed to load`, `Page not found`) and names the route. |
| A form submission is refused unexpectedly | `submitForm` reports the visible text; the negative journey uses `submitExpectingRefusal` to assert the domain refusal instead. |
| A select renders an empty menu | the contract spec asserts every published select declares options; a missing option list fails naming the page and field. |
| A row action misses its row | `rowAction` scopes the click to the smallest row container and fails naming the row text. |
| A spec reaches a DB/DSN/raw port | `assertNoBackdoor` fails the run before any test executes. |
| A scenario lacks its business subtitle | `assertSubtitles` fails the run before any test executes. |
| Another run holds the fleet | `takeFleetLockWaiting` names the holder and waits on a bounded poll; a holder whose pid is gone is reclaimed (a killed run never reaches teardown). Only an exhausted budget fails with the engine's refusal naming the live holder. |

## 7. Concurrency & Performance Model

One worker, no parallelism (`fullyParallel: false`, `workers: 1`), serial inside
each spec file: the journeys build on the tenant's earlier state (a person, a
deal, a criterion). Files run in a fixed order. The page walk is a single serial
test over the manifest so its per-page failure names the exact page. A full
browser launch per test is bounded by the per-test budget (`timeout: 300_000`).

## 8. Invariants, Insecure-Defaults Rejected, Unsafe Rationale

1. **UI + BFF proxy only** - a setup step impossible through the UI/API is a
   product gap, filed as a backend story, never worked around with SQL.
2. **Authorization is earned like an operator's or a broker's** - the session
   comes from the app's SSO and the tenant Auth sign-in.
3. **Every URL is derived** from `SENTIN8_DOMAIN` and the run's org/env
   coordinates; no literal hostname, no localhost fallback.
4. **Strict by default** - an unexpected console error or HTTP >= 400 fails the
   test; an expected refusal is declared in the spec that owns it.
5. **Every scenario explains the business consequence of its failure** - the
   observer's subtitle rule, enforced by the preflight guard.
6. **The page manifest mirrors the services** - a page a service publishes that
   is not in the manifest is a review gap, and the manifest title is asserted
   against the service's own page definition.
7. **No secret in any fixture, log or artifact**: the persona passwords are test
   data; key material never leaves the platform.

## 9. Testing Strategy

This repo IS the top of the Lend8 test pyramid; its own tests are the product.

```mermaid
graph TD
    E2E["lend8-e2e: broker and operator journeys (browser + BFF proxy)"] --> INT["service integration suites"]
    INT --> UNIT["unit suites (range evaluation, lifecycle matrix, settlement)"]
```

- `npm run lint` (tsc) and `npm run guards` (no-backdoor, subtitle) gate the
  suite itself.
- `tests/sdui_pages.spec.ts` asserts coverage of the whole published surface;
  the per-surface specs assert depth.
- A live run needs a booted fleet and the platform CLI; global setup provisions
  the tenant the run drives.

## 10. Open Questions

- A live run needs the tenant's on-demand TLS leaves to be issued; on a host
  whose certificate issuance budget for the window is exhausted the console
  origin does not get a leaf until the window resets.
- Which app slugs are the default in each environment is runtime data; the
  suite reads them from `LEND8_E2E_ADMIN_APP` (default `lend8-admin`) and
  `LEND8_E2E_APP` (default `lend8-app`).
- The audit drain and the bus stream family reads are gated on platform scopes
  the operator token may not carry in every realm; the spec asserts the surface
  answers and records the absence rather than masking it.

---

**Architecture & Design:** lend8:e2e and its underlying concepts were designed
by [Hamid Jahanzad](https://www.linkedin.com/in/hamidjahanzad/).
