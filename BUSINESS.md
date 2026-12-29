<!--
SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
SPDX-FileCopyrightText: Copyright Contributors to the Lend8:E2E
SPDX-License-Identifier: Apache-2.0
-->

# Lend8:E2E - Business Requirements & Functionality

> Audience: product owners and business analysts. See
> [architecture](README.md) and [detailed design](DESIGN.md).

## 1. Business Purpose

Lend8:E2E is the **marketplace-truth plane** of a Lend8 deployment: it proves
that the parties operating the mortgage marketplace can actually do their jobs
through the product - at the tenant domain, in a real browser, over the BFF
proxy - rather than in a unit test.

It delivers:

- **Proof the console works for the operator, not just the service.** A page
  that renders an error string, or a BFF path that only works against a
  localhost fallback, fails here.
- **Coverage of the whole published surface.** Every page the seven services
  publish is walked and every one must paint its title and card without an
  error state.
- **The broker and operator journeys end to end** - persons and licences
  (accounts), the deal lifecycle (mortgages), lending boxes and match
  (criteria), offers and settlement (offers), amendments (amendments), the
  one-shot share (sharing) and deal chat (messaging).
- **The product app journey** - a broker signs in, reaches every product page
  and posts a deal through the app's own transport.
- **The boundaries that protect the data** - a foreign tenant origin, an
  unauthenticated read, a CSRF-less mutation, a forged bearer and a
  cross-instance session are all refused.
- **Genericity** - a second lender is a person row plus a criterion row, usable
  through the same surfaces with no code change.

## 2. Business Scope

| # | Capability | What the business gets |
|---|---|---|
| 1 | Console access | A staff operator signs in once at the tenant domain and works |
| 2 | Page coverage | Every service-published console page loads; a broken page is caught even when no scenario visits it |
| 3 | Account journeys | Record a person and a licence, normalize the email key, move the registration status, refuse an unknown role |
| 4 | Deal journeys | Create a draft deal, post it, move it through the lifecycle matrix, refuse a terminal transition and an invalid body, expire a past-dated deal |
| 5 | Criteria journeys | Publish a lending box, prove inclusive bounds and range validation, exclude the unconstrained criterion, match a posted deal |
| 6 | Offer journeys | Post an offer, prove the posted/received mirror and the status matrix, settle on a terminal deal, refuse an invalid rate |
| 7 | Amendment journeys | Record an amendment on an existing deal, refuse an unknown status, refuse a not-found read |
| 8 | Share journeys | Create the one-shot share, prove the audit record and the deleted row, refuse an invalid receiver |
| 9 | Chat journeys | Send a message, settle moderation, mark seen, hide a rejected body in the receiver view |
| 10 | Product app | A broker signs in, every product page renders, a deal created through the app transport reads back |
| 11 | Platform integration | Health, OpenAPI and SDUI per service, the enrollment registry, the audit drain, the outbox relay, the Shield policy set, the scope catalog |
| 12 | Boundaries | Foreign tenant origin, unauthenticated read, CSRF-less mutation, forged bearer, cross-instance session all refused |
| 13 | Genericity | A second lender works through the generic person and criterion rows |

**What the suite does NOT own**

| Out of scope | Owner |
|---|---|
| The console and product app | `lend8-admin` and `lend8-app` |
| The services' operator pages and admin data endpoints | the seven Lend8 services (`src/admin_ui.rs`) |
| Provisioning the platform (org, env, app instances, users) | `sentin8-cli` and the platform admin APIs |
| Browser/session/guard mechanics | `@sentin8/e2e-engine` |
| Domain validity and state | the services' own suites |

## 3. Business Capabilities

| Capability | Business rule |
|---|---|
| Run isolation | Each run provisions its own tenant, staff operator and broker; a run needs no database reset |
| UI-only | Every journey is driven through the browser and the BFF proxy; no direct SQL and no direct backend call |
| Strict pass | An unexpected console error or HTTP status at or above 400 fails the journey; an expected refusal is declared in the spec that owns it |
| Explainable failure | Every scenario carries the business consequence of its failure, enforced before the run starts |
| Surface coverage | The page manifest mirrors the services; the page walk fails naming the exact page |

## 4. Business Events

The suite emits no domain event. Operator and broker actions it drives cause
the owning service to emit its own events (`lend8:accounts:person:registered`,
`lend8:mortgages:mortgage:posted`, `lend8:mortgages:mortgage:status`,
`lend8:criteria:criterion:saved`, `lend8:criteria:match:recorded`,
`lend8:offers:offer:posted`, `lend8:offers:offer:settled`,
`lend8:amendments:amendment:posted`, `lend8:sharing:share:created`,
`lend8:messaging:message:sent`, `lend8:messaging:message:moderated`,
`lend8:messaging:message:seen`). The suite asserts the state those events
represent through the service's own read surface.
