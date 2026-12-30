<!--
SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
SPDX-FileCopyrightText: Copyright Contributors to the Lend8:E2E
SPDX-License-Identifier: Apache-2.0
-->

# Lend8:E2E - broker and operator journeys over the BFF proxy

Playwright TypeScript suite that drives the Lend8 operator console and the Lend8
product app through a real browser. It uses only the browser and the Sentin8
BFF proxy: no direct SQL, no direct backend calls and no certificate-verification
bypass.

## 1. Summary

The suite proves the marketplace end to end at the tenant domain: a staff
operator signs in at the tenant Auth, the console bootstraps through its own
BFF, and the operator works every Lend8 surface - persons and licences on
accounts, the deal lifecycle on mortgages, the lending boxes and match on
criteria, posted and received offers on offers, the amendment record on
amendments, the one-shot share on sharing and deal chat on messaging. A broker
signs in through the product app, reaches every product page and posts a deal
through the app's own transport. A foreign-tenant origin, an unauthenticated
or CSRF-less request and a cross-instance session are refused.

## 2. Motivation

A service that answers its own health probe can still be unreachable by a real
operator, and a console page whose widget definition or data endpoint is wrong
renders an error string that no service test notices. The suite runs the same
path a human runs - tenant TLS, BFF session, the console shell, the SDUI pages,
the product app - so a deployment that only works in a unit test fails here.

## 3. Architecture & High-Level Design

```mermaid
graph TD
    SPEC["Playwright specs"] -->|"browser (tenant origin)"| ADMIN["Lend8:Admin console<br/>SDUI rendering host"]
    SPEC -->|"browser (tenant origin)"| APP["Lend8 product app"]
    SPEC -->|"app BFF proxy (session + CSRF)"| BFF["Sentin8:BFF<br/>/proxy/lend8-*"]
    ADMIN -->|"BFF session"| BFF
    APP -->|"BFF session"| BFF
    BFF --> ACC["Lend8:Accounts"]
    BFF --> MTG["Lend8:Mortgages"]
    BFF --> OFF["Lend8:Offers"]
    BFF --> CRT["Lend8:Criteria"]
    BFF --> AMD["Lend8:Amendments"]
    BFF --> SHR["Lend8:Sharing"]
    BFF --> MSG["Lend8:Messaging"]
    SETUP["tests/global-setup.ts"] -->|"sentin8-cli"| SYS["Sentin8:Sys<br/>org / env / services / app instances"]
    SETUP -->|"sentin8-cli"| VERT["vertical init + enroll"]
```

Global setup runs once per run: it provisions a fresh tenant org and prod env
through the platform CLI, enrolls the seven lend8 services and the two apps,
enables the seven services on that env, installs the `lend8-admin` console and
the `lend8-app` product app, creates the staff operator and the broker persona
in the tenant Auth env and joins them to the groups their sessions need. It
writes the run meta to `.tmp/test-meta.json` and warms the tenant's on-demand
TLS leaves.

## 4. Key Traits and Data Structures

- `fixtures/env.ts` derives every origin from `SENTIN8_DOMAIN` and the run's
  org/env coordinates through the shared e2e engine; nothing is hardcoded to a
  developer machine.
- `fixtures/session.ts` signs a persona in through each app's own SSO redirect
  and Auth's test bridge (`window.sentin8TestSignIn`), then opens a BFF proxy
  client carrying the session cookies and the CSRF header.
- `fixtures/console.ts` drives the console: hash routes (`#/{service}/{page}`),
  the SDUI page title and card paint check, labelled form filling (including
  select choices), refusal detection, and row actions scoped to one row card.
- `fixtures/pages.ts` is the manifest of every page the seven services publish,
  so a page added to a service that never reaches the page walk is an obvious
  omission.
- `fixtures/lend8.ts` keeps the Lend8 record shapes and the proxied arrangement
  helpers (person, licence, deal, criterion, offer) in one place.
- `fixtures/audit.ts` reads the platform audit trail through Sentin8:Sys.
- `fixtures/strict.ts` records every console error and HTTP failure and fails
  the test if any occurred; a negative journey declares its expected refusal
  through `strict.expectHttpFailure(...)`, so the expectation is visible in the
  spec.
- `fixtures/state.ts` is the typed run meta global setup writes and every spec
  reads.

## 5. Rationale, Trade-offs, and Alternatives

- **Browser and BFF only.** A direct backend call would bypass the session and
  the tenant resolution the operator depends on. The cost is a real running
  stack; the benefit is that the journey proves the path the operator uses.
- **Proxied API for arrangement and assertion.** The suite's arrangement of the
  records the console forms do not own (a person row a deal references, a
  criterion a deal matches) and its assertions of what an operator action
  produced ride the app's own BFF transport - the same `/proxy/lend8-*` path,
  cookie and CSRF header the console uses - never a direct service host.
- **Strict console and HTTP assertions.** An ignored 500 hides a broken page.
- **Rejected:** seeding rows with direct SQL, bypassing TLS verification, a
  localhost base URL, or a certificate-verification bypass.

## 6. Internal Implementation & Invariants

Every spec navigates to the tenant-derived origin and signs the persona in
through the app. The preflight guards (`assertNoBackdoor`, `assertSubtitles`)
run before any test, so a spec that reached a database or a raw infra port, or
one that explains no business consequence, fails the run before a browser
launches. The fleet lock is held for the run and released at teardown.

The lock is tree-local and shared with the other vertical suites, so two runs
never overlap. A lock whose holder pid is gone (a killed run never reaches
teardown) is reclaimed and logged; a live holder is waited for on a bounded poll
(`LEND8_E2E_LOCK_WAIT_S`, default 900 s; `0` fails fast naming the holder), so a
concurrent peer suite costs wait time instead of a red exit for a run that never
started.

Run through the Makefile: `make install`, `make lint`, `make test` (or a single
surface via `make console`, `make pages`, `make contract`, `make accounts`,
`make mortgages`, `make criteria`, `make offers`, `make amendments`,
`make sharing`, `make messaging`, `make app`, `make platform`, `make refusals`,
`make tenancy`). The suite requires a running Lend8 fleet and the platform CLI;
the tenant is provisioned by global setup.

| Suite | File | Coverage |
|---|---|---|
| Console | `tests/console.spec.ts` | console bootstrap through the tenant BFF, the settings tenant identity, every sidebar section, the tenant isolation canary |
| SDUI pages | `tests/sdui_pages.spec.ts` | every published page of all seven services paints its title and card without an error state; every list page resolves its data endpoint |
| SDUI contract | `tests/sdui_contract.spec.ts` | every manifest page resolves to a service-published definition with the manifest title; an unknown page route is refused 404; every page-level action target resolves and every select declares its options |
| Accounts | `tests/accounts.spec.ts` | person upsert through the console, email normalization and role merge, the registration status lifecycle, licence creation through the console and the unknown-role refusal |
| Mortgages | `tests/mortgages.spec.ts` | draft creation through the console, post and the lifecycle matrix, terminal-status refusals, validation and not-found boundaries, the closing-date expiry sweep |
| Criteria | `tests/criteria.spec.ts` | criterion creation through the console, inclusive bounds and malformed range refusal, the unconstrained criterion excluded from the match, the posted deal matched |
| Offers | `tests/offers.spec.ts` | offer posting through the console, the posted/received mirror, the offer status matrix, settlement on a terminal deal, validation boundaries |
| Amendments | `tests/amendments.spec.ts` | amendment recording through the console, unknown-status refusal, not-found boundary |
| Sharing | `tests/sharing.spec.ts` | one-shot share through the console with the audit record and the deleted row, invalid receiver refusal, receiver email normalization |
| Messaging | `tests/messaging.spec.ts` | message send through the console with sender and receiver views, moderation settle and seen state, the rejected body hidden in the receiver view, validation boundaries |
| Product app | `tests/app.spec.ts` | broker sign-in through the product app SSO, every product page renders, a deal created through the app transport, the broker scope set |
| Platform | `tests/platform.spec.ts` | health, OpenAPI and SDUI for every service, the enrollment registry and instance whitelists, the audit drain to Sys, the outbox relay to the Bus, the Shield scope-mirror policy set, the scope catalog |
| Refusals | `tests/refusals.spec.ts` | unauthenticated proxy read, CSRF-less mutation, unknown SDUI page paints an error, forged bearer and anonymous product-app reads, the app BFF blocking the platform-only services |
| Tenancy | `tests/tenancy.spec.ts` | cross-instance session refusal, the console session refused by the product app BFF, a second lender criterion and offer usable through the same surfaces, the env scoping of a person read |

## 7. Unresolved Questions / Future Designs

- A live run needs a booted fleet and the platform CLI; global setup provisions
  the tenant the run drives. `vertical init` reads the services' SQL migrations
  from their built binaries, so the group `make build` must run first.
- A live run needs the tenant's on-demand TLS leaves to be issued; on a host
  whose certificate issuance budget for the window is exhausted the console
  origin does not get a leaf until the window resets; the suite reports the
  concrete fetch failure rather than masking it.
- Which app slugs are the default in each environment is runtime data; the
  suite reads them from `LEND8_E2E_ADMIN_APP` (default `lend8-admin`) and
  `LEND8_E2E_APP` (default `lend8-app`).

---

**Architecture & Design:** lend8:e2e and its underlying concepts were designed
by [Hamid Jahanzad](https://www.linkedin.com/in/hamidjahanzad/).
