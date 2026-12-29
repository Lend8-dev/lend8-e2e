// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Lend8:E2E
// SPDX-License-Identifier: Apache-2.0

// sdui_pages.spec.ts - every operator page the Lend8 services publish renders.
//
// The service suites assert behaviour over the API and touch the two or three
// pages a scenario needs. That leaves the REST of the console unexamined, and
// the failure mode is silent: a page whose widget definition is wrong, or whose
// `data_endpoint` does not exist, paints "No data." or an error string and no
// test notices.
//
// This walks every SDUI page in all seven Lend8 services and asserts that it
// reached a real definition. It is deliberately shallow - one navigation per
// page - because its job is coverage of the SURFACE, not of any one behaviour.
// The scenario specs cover depth.

import { test, expect } from '../fixtures/strict.js';
import { gotoRoute, expectPagePaints } from '../fixtures/console.js';
import { PAGE_MANIFEST, allPages } from '../fixtures/pages.js';
import { logStep } from '../fixtures/log.js';
import { openOperatorSession } from '../fixtures/session.js';
import { loadMeta } from '../fixtures/state.js';

test.describe('SDUI pages - every operator page renders', () => {
  test.describe.configure({ mode: 'serial' });

  test(
    'every page of the seven lend8 services loads without an error',
    {
      annotation: {
        type: 'subtitle',
        description:
          'The console is the product surface, so a page that cannot load is a feature an ' +
          'operator does not have. This walks all thirty-one SDUI pages and fails on any ' +
          'error state, so a broken widget definition or a missing data endpoint is caught ' +
          'even when no scenario happens to visit that page.',
      },
    },
    async ({ browser }) => {
      // A full pass is 31 navigations with a network fetch each; the default
      // 5-minute budget is comfortable but be explicit about it.
      test.setTimeout(240_000);

      const meta = loadMeta();
      const context = await browser.newContext({
        ignoreHTTPSErrors: true,
        bypassCSP: true,
      });
      try {
        const session = await openOperatorSession(context, meta);
        const page = session.page;

        // Confirm the console shell is up: the signed-in operator sees the
        // sidebar sections and the landing page.
        const landing = PAGE_MANIFEST[0].pages[0];
        await gotoRoute(page, landing.route, 2_000);
        await expectPagePaints(page, landing);

        let painted = 1;
        for (const service of PAGE_MANIFEST) {
          for (const spec of service.pages) {
            if (spec.route === landing.route) continue;
            await gotoRoute(page, spec.route);
            await expectPagePaints(page, spec);
            painted += 1;
            logStep(`[SDUI] ${service.service} ${spec.route} rendered "${spec.title}"`, 'pages');
          }
        }

        expect(
          painted,
          `every manifest page must have painted (${allPages().length} listed)`,
        ).toBe(allPages().length);
        await session.close();
      } finally {
        await context.close();
      }
    },
  );

  test(
    'every page paints its data table empty state or rows, never a fetch failure',
    {
      annotation: {
        type: 'subtitle',
        description:
          'A page whose data endpoint is not served paints a fetch error inside a valid ' +
          'page shell, so the title check alone would pass. This asserts the table widget ' +
          'resolved its endpoint against the service on a fresh environment.',
      },
    },
    async ({ operator }) => {
      const page = operator.page;
      const listPages = PAGE_MANIFEST.flatMap((s) => s.pages).filter((p) => !p.route.endsWith('/new'));
      for (const spec of listPages) {
        await gotoRoute(page, spec.route);
        await expectPagePaints(page, spec);
      }
      logStep(`walked ${listPages.length} list pages`, 'pages');
    },
  );
});
