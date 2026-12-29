// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Lend8:E2E
// SPDX-License-Identifier: Apache-2.0

// refusals.spec.ts - the operator console's refusal boundaries.
//
// A Lend8 operator surface must fail closed. These journeys prove the
// boundaries that protect it: an unauthenticated browser cannot read a Lend8
// admin surface through the app BFF, a mutation without the CSRF token is
// refused, and the console does not paint an unknown page as if it existed.
//
// Every call rides the app's own BFF origin, carrying the browser's session
// cookies exactly as the console does - never a direct backend call.

import { test, expect } from '../fixtures/strict.js';
import { gotoRoute, visibleText, expectPagePaints } from '../fixtures/console.js';
import { logStep } from '../fixtures/log.js';
import { pagesOf } from '../fixtures/pages.js';

const MORTGAGE_OVERVIEW = pagesOf('lend8-mortgages')[0];

test.describe('Lend8 operator refusal boundaries', () => {
  test(
    'an unauthenticated browser cannot read a Lend8 admin surface through the app BFF',
    {
      annotation: {
        type: 'subtitle',
        description:
          'The Lend8 admin surfaces read tenant-scoped person, deal and offer data. If an ' +
          'unauthenticated request were served, anyone who can reach the tenant hostname could ' +
          'read the tenant private records - the entire access model would be void.',
      },
    },
    async ({ browser, meta }) => {
      const context = await browser.newContext({ ignoreHTTPSErrors: true });
      const page = await context.newPage();
      const url = `https://${meta.adminBffHostname}/proxy/lend8-mortgages/v1/admin/mortgages`;
      const res = await page.request.get(url, { failOnStatusCode: false });

      expect(
        res.status(),
        `an unauthenticated GET ${url} must be refused (401 or 403, never 2xx)`,
      ).toBeGreaterThanOrEqual(400);
      expect([401, 403].includes(res.status()), `refusal status was ${res.status()}`).toBe(true);
      logStep(`unauthenticated proxy read refused with HTTP ${res.status()}`, 'refusals');
      await context.close();
    },
  );

  test(
    'a mutation through the app BFF without the CSRF token is refused',
    {
      annotation: {
        type: 'subtitle',
        description:
          'Every Lend8 mutation (person record, deal post, offer, amendment, share) rides a ' +
          'session cookie. Without the double-submit CSRF token a malicious page could drive ' +
          'those mutations through an operator browser - a cross-site request would post or ' +
          'settle deals.',
      },
    },
    async ({ operator }) => {
      const page = operator.page;
      // The page request context carries the BFF session cookie but we omit the
      // CSRF header the proxy requires on a mutation.
      const url = `${operator.bff}/proxy/lend8-accounts/v1/persons`;
      const res = await page.request.post(url, {
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        data: JSON.stringify({ full_name: 'CSRFLess Person', email: 'csrfless@example.test' }),
        failOnStatusCode: false,
      });
      expect(res.status(), `a POST ${url} without x-bff-csrf must be refused (403)`).toBe(403);
      logStep('CSRF-less mutation refused with HTTP 403', 'refusals');
    },
  );

  test(
    'the console paints an unknown SDUI page as an error, never as a working page',
    {
      annotation: {
        type: 'subtitle',
        description:
          'A console route the service does not publish must fail visibly. If the console ' +
          'painted an empty or fabricated page for an unknown route, an operator could believe ' +
          'a surface exists and act on nothing.',
      },
    },
    async ({ operator, strict }) => {
      const page = operator.page;
      // The console GETs the unknown page definition through its own BFF; the
      // service answers 404, so the page is EXPECTED to fail.
      strict.expectHttpFailure(/\/v1\/admin\/ui\/does-not-exist$/, 404);
      strict.expectConsoleFailure('does-not-exist');

      await gotoRoute(page, '/lend8-mortgages/does-not-exist', 2_000);
      const text = await visibleText(page);
      expect(
        text.toLowerCase().includes('unknown') ||
          text.toLowerCase().includes('error') ||
          text.toLowerCase().includes('not found'),
        `an unknown page route must paint an error, got:\n${text.slice(0, 400)}`,
      ).toBe(true);
      // The known pages still paint after the failed route: the shell recovers.
      await gotoRoute(page, MORTGAGE_OVERVIEW.route, 1_500);
      await expectPagePaints(page, MORTGAGE_OVERVIEW);
      logStep('unknown SDUI route painted an error and the shell recovered', 'refusals');
    },
  );

  test(
    'an unauthenticated request to the product app BFF is refused and a foreign bearer is rejected',
    {
      annotation: {
        type: 'subtitle',
        description:
          'The product app BFF proxies the customer services. If an unauthenticated request or ' +
          'a forged bearer were served, anyone could read the tenant deals through the public ' +
          'app hostname.',
      },
    },
    async ({ browser, meta }) => {
      const context = await browser.newContext({ ignoreHTTPSErrors: true });
      const page = await context.newPage();
      const url = `https://${meta.productBffHostname}/proxy/lend8-mortgages/v1/mortgages`;
      const anon = await page.request.get(url, { failOnStatusCode: false });
      expect(
        [401, 403].includes(anon.status()),
        `an unauthenticated product-app read must be refused 401/403 (status ${anon.status()})`,
      ).toBe(true);

      const forged = await page.request.get(url, {
        headers: { authorization: 'Bearer not-a-real-token' },
        failOnStatusCode: false,
      });
      expect(
        [401, 403].includes(forged.status()),
        `a forged bearer must be refused 401/403 (status ${forged.status()})`,
      ).toBe(true);
      logStep('product app BFF refused anonymous and forged-bearer reads', 'refusals');
      await context.close();
    },
  );

  test(
    'an operator session cannot reach a platform-only service through the app BFF',
    {
      annotation: {
        type: 'subtitle',
        description:
          'The app BFF blocks the platform-only services (auth, app, sys, tls). If an app ' +
          'session could reach them, a tenant operator could read or mutate platform state ' +
          'through the customer app - the platform boundary would be broken.',
      },
    },
    async ({ operator }) => {
      const page = operator.page;
      for (const blocked of ['sys', 'auth', 'app']) {
        const url = `${operator.bff}/proxy/${blocked}/v1/health`;
        const res = await page.request.get(url, { failOnStatusCode: false });
        expect(
          res.status() === 403 || res.status() >= 400,
          `the app BFF must block /proxy/${blocked} (status ${res.status()})`,
        ).toBe(true);
      }
      logStep('app BFF blocked the platform-only services', 'refusals');
    },
  );
});
