// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Lend8:E2E
// SPDX-License-Identifier: Apache-2.0

// Lend8 console journeys - UI only through the browser and the BFF proxy.
//
// The run's org/env coordinates come from the environment; nothing is hardcoded
// to a developer machine. Global setup provisions the tenant, enrolls the
// seven lend8 services, enables them, installs the console and the product app
// and creates the staff operator; these journeys then drive the console
// exactly as an operator would.

import { test, expect } from '../fixtures/strict.js';
import { gotoRoute, expectPagePaints, visibleText } from '../fixtures/console.js';
import { logStep } from '../fixtures/log.js';
import { PAGE_MANIFEST, pagesOf } from '../fixtures/pages.js';

const MORTGAGE_OVERVIEW = pagesOf('lend8-mortgages')[0];

test.describe('Lend8 operator console journeys', () => {
  test(
    'the operator reaches the console through the tenant BFF with a real domain',
    {
      annotation: {
        type: 'subtitle',
        description:
          'An operator signs in once at the tenant domain and works. If the console cannot ' +
          'bootstrap through its own BFF on the tenant origin, no Lend8 operator action is ' +
          'possible at all - the deployment is unusable even when every service is healthy.',
      },
    },
    async ({ operator }) => {
      const page = operator.page;
      const origin = new URL(page.url()).origin;

      // The app bootstrap must reach the BFF on the tenant domain, never a
      // localhost fallback.
      expect(origin).not.toContain('localhost');
      expect(operator.bff).toContain('bff.');

      await gotoRoute(page, MORTGAGE_OVERVIEW.route, 2_000);
      await expectPagePaints(page, MORTGAGE_OVERVIEW);

      const text = await visibleText(page);
      expect(
        text.toLowerCase().includes('mortgages'),
        'the signed-in console renders the operator shell and its mortgages surface',
      ).toBe(true);

      // A signed-in operator sees the session scopes on the settings page: an
      // empty scope set means the app-instance group membership did not land
      // and every action would be refused.
      await gotoRoute(page, '/settings', 1_500);
      const settings = await visibleText(page);
      expect(
        settings.includes('lend8:mortgages:') ||
          settings.includes('lend8:accounts:') ||
          settings.includes('lend8:offers:'),
        'the operator session carries the Lend8 scopes from the console instance group',
      ).toBe(true);
      logStep('operator reached the console through the tenant BFF', 'console');
    },
  );

  test(
    'the console renders the tenant identity and the signed-in operator scope set',
    {
      annotation: {
        type: 'subtitle',
        description:
          'The console settings page is the operator proof of which tenant the console is ' +
          'bound to. If it shows a placeholder tenant or no scopes, the console is mis-bound ' +
          'and every action it takes lands in the wrong place.',
      },
    },
    async ({ operator, meta }) => {
      const page = operator.page;
      await gotoRoute(page, '/settings', 1_500);

      const text = (await visibleText(page)).toLowerCase();
      expect(text.includes('settings'), 'settings page renders its heading').toBe(true);
      expect(
        text.includes('organization_id') && text.includes('environment_id'),
        'settings page states the tenant identity',
      ).toBe(true);
      // The tenant env id the console bound to is the one the suite provisioned.
      expect(
        text.includes(meta.envId.toLowerCase()) || text.includes(meta.orgDomain.toLowerCase()),
        'settings page names the provisioned tenant',
      ).toBe(true);
      logStep('console settings page states the tenant identity', 'console');
    },
  );

  test(
    'the console sidebar sections render for every lend8 service',
    {
      annotation: {
        type: 'subtitle',
        description:
          'The console sidebar is how the operator reaches a service. If a service section ' +
          'is missing from the shell, the operator has no surface for that service even when ' +
          'its pages resolve.',
      },
    },
    async ({ operator }) => {
      const page = operator.page;
      await gotoRoute(page, MORTGAGE_OVERVIEW.route, 1_500);
      await expectPagePaints(page, MORTGAGE_OVERVIEW);

      const text = (await visibleText(page)).toLowerCase();
      // The sidebar carries one section per service; the pages themselves are
      // walked exhaustively by the page-walk spec.
      const sections = PAGE_MANIFEST.map((s) => s.label.toLowerCase());
      const missing = sections.filter((label) => !text.includes(label));
      expect(
        missing,
        `every lend8 service section must render in the console sidebar (missing: ${missing.join(', ')})`,
      ).toHaveLength(0);
      logStep('every lend8 sidebar section renders', 'console');
    },
  );

  test(
    'the tenant isolation canary: a foreign tenant origin is not served',
    {
      annotation: {
        type: 'subtitle',
        description:
          'A Lend8 tenant must never be able to reach another tenant through the console ' +
          'origin. If a foreign tenant hostname served content, one tenant could read ' +
          "another's person records and deals - the platform's isolation guarantee would be " +
          'broken at the edge.',
      },
    },
    async ({ browser, meta }) => {
      const context = await browser.newContext({ ignoreHTTPSErrors: true });
      const page = await context.newPage();
      const foreign = `https://${meta.appSlug}.${meta.envSlug}.unauthorized-tenant.${meta.orgDomain}`;
      let status = 0;
      try {
        const response = await page.goto(foreign, {
          waitUntil: 'domcontentloaded',
          timeout: 15_000,
        });
        status = response?.status() ?? 0;
      } catch {
        // A TLS or host resolution refusal is a valid denial.
        status = 421;
      }
      expect(
        status === 0 || status >= 400,
        `foreign tenant origin ${foreign} must not serve content (status ${status})`,
      ).toBe(true);
      await context.close();
    },
  );
});
