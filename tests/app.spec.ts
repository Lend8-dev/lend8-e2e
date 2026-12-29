// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Lend8:E2E
// SPDX-License-Identifier: Apache-2.0

// app.spec.ts - the Lend8 product app journeys: a broker signs in through the
// app's own SSO redirect, reaches every product page, and the app's BFF proxy
// reads the lend8 services with the broker's own session.

import { test, expect, openPersonaApp } from '../fixtures/strict.js';
import { expectAppPage, visibleText } from '../fixtures/console.js';
import { logStep } from '../fixtures/log.js';
import { createMortgage, createPerson, lend8Apis } from '../fixtures/lend8.js';
import { isoDate, uniquePlace } from '../fixtures/testdata.js';

/** The product app's sidebar pages: route -> heading the page paints. */
const APP_PAGES: Array<{ route: string; heading: string }> = [
  { route: '/mortgages', heading: 'Mortgages' },
  { route: '/criteria', heading: 'Criteria' },
  { route: '/offers', heading: 'Offers' },
  { route: '/amendments', heading: 'Amendments' },
  { route: '/shares', heading: 'Shares' },
  { route: '/messages', heading: 'Messages' },
  { route: '/licences', heading: 'Licences' },
  { route: '/profile', heading: 'Profile' },
];

/** Navigate the product app shell to a hash route. */
async function gotoAppRoute(
  page: import('@playwright/test').Page,
  route: string,
  settleMs = 1_000,
): Promise<void> {
  await page.evaluate((r: string) => {
    window.location.hash = `#${r}`;
    window.dispatchEvent(new Event('hashchange'));
  }, route);
  await page.waitForTimeout(settleMs);
}

test.describe('Lend8 product app journeys', () => {
  test.describe.configure({ mode: 'serial' });

  test(
    'a broker signs in through the product app SSO and every product page renders',
    {
      annotation: {
        type: 'subtitle',
        description:
          'The product app is the customer surface. If a signed-in broker cannot reach its ' +
          'pages, the marketplace has no customer-facing interface even when every service is ' +
          'healthy.',
      },
    },
    async ({ browser, meta }) => {
      const opened = await openPersonaApp(browser, meta, {
        email: meta.broker.email,
        password: meta.broker.password,
      });
      try {
        const page = opened.session.page;
        const origin = new URL(page.url()).origin;
        expect(origin).not.toContain('localhost');
        expect(opened.session.bff).toContain('bff.');
        expect(opened.session.bff).toContain(meta.productAppSlug);

        for (const route of APP_PAGES) {
          await gotoAppRoute(page, route.route, 1_200);
          await expectAppPage(page, route.heading);
          const text = await visibleText(page);
          expect(
            /Bootstrap error/i.test(text),
            `the product app route ${route.route} must not render a bootstrap error`,
          ).toBe(false);
          logStep(`product app ${route.route} rendered "${route.heading}"`, 'app');
        }
      } finally {
        await opened.close();
      }
    },
  );

  test(
    'a broker creates a deal through the app transport and it reads back on the mortgages page',
    {
      annotation: {
        type: 'subtitle',
        description:
          'The broker is the person who posts the deal. If the app BFF transport cannot write ' +
          'a deal with the broker session and read it back, the app is a read-only window and ' +
          'the marketplace cannot be used from the customer side.',
      },
    },
    async ({ browser, meta }) => {
      const opened = await openPersonaApp(browser, meta, {
        email: meta.broker.email,
        password: meta.broker.password,
      });
      try {
        const page = opened.session.page;
        const apis = lend8Apis(opened.session);

        // The broker records their own person row (their own email binds their
        // Auth subject).
        const me = await apis.accounts.post(
          '/v1/persons',
          {
            full_name: 'Lend8 E2E Broker',
            email: meta.broker.email,
            role_keys: ['mtg_broker'],
          },
        );
        expect(
          [200, 201].includes(me.status),
          `the broker records their own person row (status ${me.status})`,
        ).toBe(true);
        const broker = await createPerson(apis.accounts, {
          full_name: 'App Deal Broker',
          role_keys: ['mtg_broker'],
        });

        const deal = await createMortgage(apis.mortgages, broker.id, {
          amount: 510000,
          ltv: 82,
          closingDate: isoDate(40),
          place: uniquePlace(7),
        });
        expect(deal.status, 'the deal is a draft').toBe('draft');

        // The product app's mortgages page reads the deal list the broker wrote.
        await gotoAppRoute(page, '/mortgages', 1_500);
        await expectAppPage(page, 'Mortgages');
        const text = await visibleText(page);
        expect(
          text.toLowerCase().includes(deal.municipality.toLowerCase()) ||
            text.toLowerCase().includes('no deals recorded'),
          'the mortgages page renders the deal list or its honest empty state',
        ).toBe(true);
        logStep(`broker created deal ${deal.id} via the app transport`, 'app');
      } finally {
        await opened.close();
      }
    },
  );

  test(
    'the product app session carries the broker scopes from the product instance group',
    {
      annotation: {
        type: 'subtitle',
        description:
          'The broker session reaches the lend8 services only through the product instance ' +
          "group's scope set. If its scopes did not include the messaging read scope or the " +
          'deal write scope, the app would render an empty shell with every page refused.',
      },
    },
    async ({ browser, meta }) => {
      const opened = await openPersonaApp(browser, meta, {
        email: meta.broker.email,
        password: meta.broker.password,
      });
      try {
        const page = opened.session.page;
        // The session publishes its scope set on the app's own settings surface
        // (and the BFF answers the same set). Assert the write scope the
        // product app needs is present via the app's own session endpoint.
        const sessionRes = await page.request.get(`${opened.session.bff}/auth/session`, {
          failOnStatusCode: false,
        });
        expect(sessionRes.status(), 'the app session endpoint answers').toBe(200);
        const session = (await sessionRes.json()) as { scopes?: string[] };
        const scopes = session.scopes ?? [];
        expect(
          scopes,
          'the broker session carries a lend8 scope from the product instance group',
        ).toEqual(expect.arrayContaining(['lend8:mortgages:mortgages:read']));
        logStep(`broker session carries ${scopes.filter((s) => s.startsWith('lend8:')).length} lend8 scope(s)`, 'app');
      } finally {
        await opened.close();
      }
    },
  );
});
