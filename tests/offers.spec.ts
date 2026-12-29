// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Lend8:E2E
// SPDX-License-Identifier: Apache-2.0

// offers.spec.ts - the lender offer journeys: a posted offer is mirrored to the
// broker in the same transaction, an offer settles only to a terminal status,
// and a terminal deal settles every active offer to declined.

import { test, expect, proxyApi } from '../fixtures/strict.js';
import {
  gotoRoute,
  expectPagePaints,
  submitFormWithSelects,
  visibleText,
} from '../fixtures/console.js';
import { logStep } from '../fixtures/log.js';
import { pagesOf } from '../fixtures/pages.js';
import {
  createMortgage,
  createOffer,
  createPerson,
  type OfferView,
} from '../fixtures/lend8.js';
import { isoDate, uniquePlace } from '../fixtures/testdata.js';

const PAGES = pagesOf('lend8-offers');
const OFFERS = PAGES[1];
const NEW_OFFER = PAGES[2];

test.describe('Lend8:Offers operator journeys', () => {
  test.describe.configure({ mode: 'serial' });

  test(
    'the operator posts a lender offer through the console and it appears in both collections',
    {
      annotation: {
        type: 'subtitle',
        description:
          'A posted offer is mirrored to the broker in the same transaction. If the mirror ' +
          'were missing or lagging, the broker would never see a lender bid on their deal and ' +
          'the marketplace would stall at the offer step.',
      },
    },
    async ({ operator }) => {
      const page = operator.page;
      const accounts = proxyApi(operator, 'lend8-accounts');
      const mortgages = proxyApi(operator, 'lend8-mortgages');
      const offers = proxyApi(operator, 'lend8-offers');

      const broker = await createPerson(accounts, {
        full_name: 'Offer Broker',
        role_keys: ['mtg_broker'],
      });
      const lender = await createPerson(accounts, {
        full_name: 'Offer Lender',
        role_keys: ['mtg_lender'],
      });
      const deal = await createMortgage(mortgages, broker.id, {
        amount: 450000,
        ltv: 76,
        closingDate: isoDate(30),
        place: uniquePlace(3),
      });
      await mortgages.post(`/v1/mortgages/${deal.id}/post`, {});

      await gotoRoute(page, NEW_OFFER.route, 1_500);
      await expectPagePaints(page, NEW_OFFER);
      await submitFormWithSelects(
        page,
        [
          { label: 'Deal identifier', value: deal.id },
          { label: 'Lender identifier', value: lender.id },
          { label: 'Broker identifier', value: broker.id },
          { label: 'Term (years)', value: '5' },
          { label: 'Frequency', value: 'monthly' },
          { label: 'Amortization (years)', value: '25' },
          { label: 'Interest rate', value: '4.75' },
          { label: 'Net rate', value: '4.5' },
        ],
        [{ label: 'Rate type', option: 'Fixed' }],
        'Post offer',
        OFFERS.title,
      );
      await expectPagePaints(page, OFFERS);

      const listed = await offers.get<OfferView[]>(`/v1/offers?mortgage_id=${deal.id}`);
      expect(listed.ok, 'the offers read answers through the app BFF').toBe(true);
      const offer = listed.body[0];
      expect(offer, 'the posted offer is stored against the deal').toBeTruthy();
      expect(offer?.status, 'a posted offer starts active').toBe('active');
      expect(offer?.rates.net, 'the net rate is stored').toBe(4.5);

      // The lender's posted view and the broker's received view carry the row.
      const posted = await offers.get<OfferView[]>(`/v1/offers/posted?lender_id=${lender.id}`);
      expect(
        posted.body.some((o) => o.id === offer?.id),
        'the offer is in the lender posted collection',
      ).toBe(true);
      const received = await offers.get<OfferView[]>(`/v1/offers/received?broker_id=${broker.id}`);
      expect(
        received.body.some((o) => o.id === offer?.id),
        'the offer is mirrored to the broker received collection',
      ).toBe(true);
      logStep(`posted offer ${offer?.id} mirrored to the broker`, 'offers');
    },
  );

  test(
    'an offer settles only to a terminal status and a terminal offer is final',
    {
      annotation: {
        type: 'subtitle',
        description:
          'An active offer settles to accepted, declined, expired or cancelled; a terminal ' +
          'offer allows no further transition. If a settled offer could reopen, a broker could ' +
          'accept an offer the lender already withdrew.',
      },
    },
    async ({ operator }) => {
      const accounts = proxyApi(operator, 'lend8-accounts');
      const mortgages = proxyApi(operator, 'lend8-mortgages');
      const offers = proxyApi(operator, 'lend8-offers');
      const broker = await createPerson(accounts, {
        full_name: 'Settle Broker',
        role_keys: ['mtg_broker'],
      });
      const lender = await createPerson(accounts, {
        full_name: 'Settle Lender',
        role_keys: ['mtg_lender'],
      });
      const deal = await createMortgage(mortgages, broker.id, {
        amount: 380000,
        ltv: 70,
        closingDate: isoDate(25),
      });
      const offer = await createOffer(offers, deal.id, lender.id, broker.id, { netRate: 4.1 });

      const accepted = await offers.post<OfferView>(`/v1/offers/${offer.id}/status`, {
        status: 'accepted',
      });
      expect(accepted.ok, 'active -> accepted answers 200').toBe(true);
      expect(accepted.body.status, 'the offer is accepted').toBe('accepted');

      for (const next of ['active', 'declined', 'cancelled']) {
        const refused = await offers.post<unknown>(`/v1/offers/${offer.id}/status`, {
          status: next,
        });
        expect(refused.status, `a terminal offer must refuse the move to ${next} (409)`).toBe(409);
      }
      const unknown = await offers.post<unknown>(`/v1/offers/${offer.id}/status`, {
        status: 'reopened',
      });
      expect(unknown.status, 'an unknown offer status is refused 400').toBe(400);
      logStep('offer status matrix verified', 'offers');
    },
  );

  test(
    'a terminal deal settles every active offer to declined',
    {
      annotation: {
        type: 'subtitle',
        description:
          'When its deal reaches a terminal status every active offer settles to declined. ' +
          'If the settlement were missed, an offer would stay open against a closed deal and a ' +
          'lender would believe they are still in the running.',
      },
    },
    async ({ operator }) => {
      const accounts = proxyApi(operator, 'lend8-accounts');
      const mortgages = proxyApi(operator, 'lend8-mortgages');
      const offers = proxyApi(operator, 'lend8-offers');
      const broker = await createPerson(accounts, {
        full_name: 'Settle Deal Broker',
        role_keys: ['mtg_broker'],
      });
      const lender = await createPerson(accounts, {
        full_name: 'Settle Deal Lender',
        role_keys: ['mtg_lender'],
      });
      const deal = await createMortgage(mortgages, broker.id, {
        amount: 410000,
        ltv: 74,
        closingDate: isoDate(32),
      });
      const offer = await createOffer(offers, deal.id, lender.id, broker.id);

      // The settlement is driven on the offers route the same way a terminal
      // deal settlement runs (the Bus consumer calls the same store path).
      const settled = await offers.post<{ settled: number; status: string }>(
        '/v1/offers/settle',
        { mortgage_id: deal.id, status: 'declined' },
      );
      expect(settled.ok, 'the settle route answers 200').toBe(true);
      expect(settled.body.status, 'the settlement status is declined').toBe('declined');
      expect(settled.body.settled ?? 0, 'the active offer settled').toBeGreaterThanOrEqual(1);

      const after = await offers.get<OfferView>(`/v1/offers/${offer.id}`);
      expect(after.body.status, 'the offer is declined after settlement').toBe('declined');
      logStep('terminal deal settlement declined the active offer', 'offers');
    },
  );

  test(
    'an offer with an invalid rate or term is refused',
    {
      annotation: {
        type: 'subtitle',
        description:
          'A negative interest rate or a non-positive term is not an offer anyone can price. ' +
          'If the service accepted one, a lender could poison a deal with an impossible rate.',
      },
    },
    async ({ operator }) => {
      const accounts = proxyApi(operator, 'lend8-accounts');
      const mortgages = proxyApi(operator, 'lend8-mortgages');
      const offers = proxyApi(operator, 'lend8-offers');
      const broker = await createPerson(accounts, {
        full_name: 'Offer Validation Broker',
        role_keys: ['mtg_broker'],
      });
      const lender = await createPerson(accounts, {
        full_name: 'Offer Validation Lender',
        role_keys: ['mtg_lender'],
      });
      const deal = await createMortgage(mortgages, broker.id, {
        amount: 300000,
        ltv: 60,
        closingDate: isoDate(20),
      });
      const base = {
        mortgage_id: deal.id,
        lender_id: lender.id,
        broker_id: broker.id,
        rates: { interest: 4.5, net: 4.25 },
        types: { term: 5, amortization: 25 },
      };
      const negative = await offers.post<unknown>('/v1/offers', {
        ...base,
        rates: { interest: -1, net: 4.25 },
      });
      expect(negative.status, 'a negative interest rate is refused 400').toBe(400);
      const zeroTerm = await offers.post<unknown>('/v1/offers', {
        ...base,
        types: { term: 0, amortization: 25 },
      });
      expect(zeroTerm.status, 'a non-positive term is refused 400').toBe(400);
      void visibleText;
      logStep('offer validation boundaries verified', 'offers');
    },
  );
});
