<!--
SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
SPDX-FileCopyrightText: Copyright Contributors to the Lend8:E2E
SPDX-License-Identifier: Apache-2.0
-->

# Lend8:E2E - broker and operator journeys over the BFF proxy.

The Lend8 end-to-end suite: it drives the operator console and the product app
through a real browser over the Sentin8 BFF proxy.

## Use cases

- An operator signs in through the console's own SSO and works every published
  SDUI page of the seven Lend8 services.
- A broker signs in through the product app, reaches every product page and
  posts a deal through the app's own transport.
- The suite arranges a record through the app's BFF proxy and asserts what the
  operator or broker action produced through the same transport.
- The boundaries fail closed: a foreign tenant origin, an unauthenticated read,
  a forged bearer, a CSRF-less mutation and a cross-instance session are
  refused.

## Full documentation

See [README.md](README.md), [DESIGN.md](DESIGN.md) and [BUSINESS.md](BUSINESS.md).
