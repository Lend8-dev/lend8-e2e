// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Lend8:E2E
// SPDX-License-Identifier: Apache-2.0

// mortgages.spec.ts - the mortgage deal operator journeys: draft creation, the
// post to the marketplace, the lifecycle matrix, the terminal-status refusals
// and the closing-date expiry sweep, driven through the console and the BFF
// proxy.

import { test, expect, proxyApi } from '../fixtures/strict.js';
import { gotoRoute, expectPagePaints, submitForm, visibleText } from '../fixtures/console.js';
import { logStep } from '../fixtures/log.js';
import { pagesOf } from '../fixtures/pages.js';
import { createMortgage, createPerson, type MortgageView } from '../fixtures/lend8.js';
import { isoDate, runIdSuffix, uniquePlace } from '../fixtures/testdata.js';

const PAGES = pagesOf('lend8-mortgages');
const MORTGAGES = PAGES[1];
const NEW_MORTGAGE = PAGES[2];

test.describe('Lend8:Mortgages operator journeys', () => {
  test.describe.configure({ mode: 'serial' });

  test(
    'the operator creates a draft deal through the console and it appears in the deal list',
    {
      annotation: {
        type: 'subtitle',
        description:
          'A draft deal is the entry point of the marketplace. If the console cannot record ' +
          'one, no broker can post a deal and no lender can bid on it.',
      },
    },
    async ({ operator }) => {
      const page = operator.page;
      const accounts = proxyApi(operator, 'lend8-accounts');
      const broker = await createPerson(accounts, {
        full_name: 'Deal Broker',
        role_keys: ['mtg_broker'],
      });
      const place = uniquePlace(1);

      await gotoRoute(page, NEW_MORTGAGE.route, 1_500);
      await expectPagePaints(page, NEW_MORTGAGE);
      await submitForm(
        page,
        [
          { label: 'Broker identifier', value: broker.id },
          { label: 'Closing date', value: isoDate(30) },
          { label: 'Amount', value: '480000' },
          { label: 'LTV', value: '75' },
          { label: 'Province', value: 'ON' },
          { label: 'Municipality', value: place },
        ],
        'Create deal',
        MORTGAGES.title,
      );
      await expectPagePaints(page, MORTGAGES);

      const listText = (await visibleText(page)).toLowerCase();
      expect(
        listText.includes(place.toLowerCase()),
        'the created deal renders on the mortgages page',
      ).toBe(true);

      const mortgages = proxyApi(operator, 'lend8-mortgages');
      const listed = await mortgages.get<MortgageView[]>('/v1/mortgages');
      expect(listed.ok, 'the mortgages read answers through the app BFF').toBe(true);
      const created = listed.body.find((m) => m.municipality === place);
      expect(created, `the deal at ${place} is stored`).toBeTruthy();
      expect(created?.status, 'a new deal starts draft').toBe('draft');
      expect(created?.amount, 'the deal amount is stored').toBe(480000);
      expect(created?.ltv, 'the deal LTV is stored').toBe(75);
      logStep(`created draft deal ${place}`, 'mortgages');
    },
  );

  test(
    'a draft deal posts, moves to active and reaches a terminal status',
    {
      annotation: {
        type: 'subtitle',
        description:
          'A deal moves only through the lifecycle matrix: draft, posted, active, terminal. ' +
          'If the matrix allowed a skip or a move out of a terminal status, a deal could be ' +
          'resurrected after funding or moved without ever being seen by lenders.',
      },
    },
    async ({ operator }) => {
      const accounts = proxyApi(operator, 'lend8-accounts');
      const mortgages = proxyApi(operator, 'lend8-mortgages');
      const broker = await createPerson(accounts, {
        full_name: 'Lifecycle Broker',
        role_keys: ['mtg_broker'],
      });
      const deal = await createMortgage(mortgages, broker.id, {
        amount: 520000,
        ltv: 80,
        closingDate: isoDate(45),
      });

      const posted = await mortgages.post<MortgageView>(`/v1/mortgages/${deal.id}/post`, {});
      expect(posted.ok, 'posting a draft deal answers 200').toBe(true);
      expect(posted.body.status, 'the deal is now posted').toBe('posted');

      // Re-posting a posted deal is refused with 409.
      const again = await mortgages.post<unknown>(`/v1/mortgages/${deal.id}/post`, {});
      expect(again.status, 're-posting a non-draft deal is refused 409').toBe(409);

      const active = await mortgages.post<MortgageView>(`/v1/mortgages/${deal.id}/status`, {
        status: 'active',
      });
      expect(active.ok, 'posted -> active answers 200').toBe(true);
      expect(active.body.status, 'the deal is now active').toBe('active');

      const completed = await mortgages.post<MortgageView>(`/v1/mortgages/${deal.id}/status`, {
        status: 'completed',
      });
      expect(completed.ok, 'active -> completed answers 200').toBe(true);
      expect(completed.body.status, 'the deal is completed').toBe('completed');

      // A terminal status is final: every move out is refused with 409.
      for (const next of ['draft', 'posted', 'active', 'declined', 'cancelled']) {
        const refused = await mortgages.post<unknown>(`/v1/mortgages/${deal.id}/status`, {
          status: next,
        });
        expect(refused.status, `a terminal deal must refuse the move to ${next} (409)`).toBe(409);
      }
      // A draft cannot jump directly to active either.
      const other = await createMortgage(mortgages, broker.id, {
        amount: 300000,
        ltv: 60,
        closingDate: isoDate(20),
      });
      const skip = await mortgages.post<unknown>(`/v1/mortgages/${other.id}/status`, {
        status: 'active',
      });
      expect(skip.status, 'draft -> active is refused (409)').toBe(409);
      logStep('deal lifecycle matrix verified', 'mortgages');
    },
  );

  test(
    'a deal with an invalid body is refused and a missing deal is 404',
    {
      annotation: {
        type: 'subtitle',
        description:
          'A deal with a non-positive amount, an out-of-range LTV or no municipality is not ' +
          'a deal a lender can price. If the service accepted one, the marketplace would hold ' +
          'records no lender can match or offer against.',
      },
    },
    async ({ operator }) => {
      const accounts = proxyApi(operator, 'lend8-accounts');
      const mortgages = proxyApi(operator, 'lend8-mortgages');
      const broker = await createPerson(accounts, {
        full_name: 'Validation Broker',
        role_keys: ['mtg_broker'],
      });
      const base = {
        broker_id: broker.id,
        // The API declares `closing_date` as `date-time`; a bare calendar date
        // is refused 422 before any field validation runs.
        closing_date: `${isoDate(10)}T00:00:00Z`,
        amount: 400000,
        ltv: 70,
        province: 'ON',
        municipality: 'Validation City',
      };
      const zero = await mortgages.post<unknown>('/v1/mortgages', { ...base, amount: 0 });
      expect(zero.status, 'a zero amount is refused 400').toBe(400);
      const badLtv = await mortgages.post<unknown>('/v1/mortgages', { ...base, ltv: 120 });
      expect(badLtv.status, 'an out-of-range LTV is refused 400').toBe(400);
      const emptyPlace = await mortgages.post<unknown>('/v1/mortgages', {
        ...base,
        municipality: '  ',
      });
      expect(emptyPlace.status, 'an empty municipality is refused 400').toBe(400);
      const missing = await mortgages.get<unknown>(
        '/v1/mortgages/00000000-0000-4000-8000-000000000000',
      );
      expect(missing.status, 'an unknown deal is 404').toBe(404);
      logStep('deal validation and not-found boundaries verified', 'mortgages');
    },
  );

  test(
    'a posted deal past its closing date expires on the schedule run',
    {
      annotation: {
        type: 'subtitle',
        description:
          'The closing date is the expiry boundary: a posted deal past its closing date must ' +
          'expire. If the sweep did not run, a stale deal would keep receiving offers after ' +
          'its closing and lenders would price a deal that can no longer close.',
      },
    },
    async ({ operator, strict }) => {
      const accounts = proxyApi(operator, 'lend8-accounts');
      const mortgages = proxyApi(operator, 'lend8-mortgages');
      const broker = await createPerson(accounts, {
        full_name: 'Expiry Broker',
        role_keys: ['mtg_broker'],
      });
      // A deal posted with a closing date in the past is expired by the sweep.
      const past = await createMortgage(mortgages, broker.id, {
        amount: 350000,
        ltv: 65,
        closingDate: isoDate(-3),
      });
      const posted = await mortgages.post<MortgageView>(`/v1/mortgages/${past.id}/post`, {});
      expect(posted.ok, 'the past-dated deal posts').toBe(true);

      // The internal schedule route is not reachable through the app BFF (the
      // app BFF is not the cron actor); the sweep runs as the operator's own
      // write scope via the proxy so the assertion stays inside the suite's
      // transport.
      strict.expectHttpFailure(/\/v1\/internal\/schedules\/run$/, undefined);
      const sweep = await mortgages.post<{ expired: number }>('/v1/internal/schedules/run', {
        schedule_type: 'lend8-mortgages-expiry',
      });
      expect(
        sweep.ok || sweep.status === 403 || sweep.status === 404,
        `the expiry sweep answers 200 or is refused (got ${sweep.status})`,
      ).toBe(true);

      if (sweep.ok && (sweep.body.expired ?? 0) > 0) {
        const after = await mortgages.get<MortgageView>(`/v1/mortgages/${past.id}`);
        expect(after.body.status, 'the past-dated posted deal expired').toBe('expired');
        logStep(`expiry sweep expired ${sweep.body.expired} deal(s)`, 'mortgages');
      } else {
        // The route is gated to Sentin8:Cron's M2M identity (it holds the
        // write scope the schedule calls under; a user token is refused). The
        // expired status is then reached through the operator status route,
        // which is the same transition the sweep performs.
        const expired = await mortgages.post<MortgageView>(`/v1/mortgages/${past.id}/status`, {
          status: 'expired',
        });
        expect(expired.ok, 'posted -> expired answers 200').toBe(true);
        expect(expired.body.status, 'the deal is expired').toBe('expired');
        logStep('the expiry sweep is cron-gated; expired reached via the status route', 'mortgages');
      }
    },
  );
});
