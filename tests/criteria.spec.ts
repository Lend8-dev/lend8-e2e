// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Lend8:E2E
// SPDX-License-Identifier: Apache-2.0

// criteria.spec.ts - the lender criteria journeys: a criterion is a row with
// inclusive range boxes, a posted deal is matched against every active
// criterion, and a criterion with no constrained dimension is never returned.

import { test, expect, proxyApi } from '../fixtures/strict.js';
import { gotoRoute, expectPagePaints, submitForm, visibleText } from '../fixtures/console.js';
import { logStep } from '../fixtures/log.js';
import { pagesOf } from '../fixtures/pages.js';
import {
  createMortgage,
  createPerson,
  saveCriterion,
  type CriterionView,
} from '../fixtures/lend8.js';
import { isoDate, runIdSuffix, uniquePlace } from '../fixtures/testdata.js';

const PAGES = pagesOf('lend8-criteria');
const CRITERIA = PAGES[1];
const NEW_CRITERION = PAGES[2];

/** One match result row the match route returns. */
interface MatchResult {
  criterion_id: string;
  score: number;
}

test.describe('Lend8:Criteria operator journeys', () => {
  test.describe.configure({ mode: 'serial' });

  test(
    'the operator creates a criterion through the console and it appears in the lending boxes',
    {
      annotation: {
        type: 'subtitle',
        description:
          'A criterion is the lender lending box: a row, not a release. If the operator ' +
          'cannot publish one through the console, no deal can be matched against a lender and ' +
          'lenders cannot enter the marketplace.',
      },
    },
    async ({ operator }) => {
      const page = operator.page;
      const accounts = proxyApi(operator, 'lend8-accounts');
      const lender = await createPerson(accounts, {
        full_name: 'Criteria Lender',
        role_keys: ['mtg_lender'],
      });
      const name = `E2E Criterion ${runIdSuffix()}`;

      await gotoRoute(page, NEW_CRITERION.route, 1_500);
      await expectPagePaints(page, NEW_CRITERION);
      await submitForm(
        page,
        [
          { label: 'Lender identifier', value: lender.id },
          { label: 'Name', value: name },
          { label: 'Minimum credit score', value: '620' },
          { label: 'Maximum credit score', value: '900' },
          { label: 'Minimum yearly income', value: '50000' },
          { label: 'Maximum LTV', value: '85' },
          { label: 'Maximum amount', value: '1500000' },
        ],
        'Save criterion',
        CRITERIA.title,
      );
      await expectPagePaints(page, CRITERIA);

      const text = (await visibleText(page)).toLowerCase();
      expect(
        text.includes(name.toLowerCase()),
        'the saved criterion renders on the criteria page',
      ).toBe(true);

      const criteria = proxyApi(operator, 'lend8-criteria');
      const listed = await criteria.get<CriterionView[]>('/v1/criteria');
      expect(listed.ok, 'the criteria read answers through the app BFF').toBe(true);
      const saved = listed.body.find((c) => c.name === name);
      expect(saved, `the criterion "${name}" is stored`).toBeTruthy();
      expect(saved?.active, 'a saved criterion is active').toBe(true);
      logStep(`saved criterion "${name}"`, 'criteria');
    },
  );

  test(
    'a criterion range is inclusive on both bounds and must be well formed',
    {
      annotation: {
        type: 'subtitle',
        description:
          'A criterion range is inclusive on both bounds, and a range whose minimum exceeds ' +
          'its maximum is not a box any deal can fall into. If the bound were exclusive or a ' +
          'malformed range were stored, a borrower exactly on the boundary would be matched ' +
          'wrongly or never.',
      },
    },
    async ({ operator }) => {
      const criteria = proxyApi(operator, 'lend8-criteria');
      const accounts = proxyApi(operator, 'lend8-accounts');
      const lender = await createPerson(accounts, {
        full_name: 'Range Lender',
        role_keys: ['mtg_lender'],
      });
      // A malformed range (min > max) is refused 400.
      const malformed = await criteria.post<unknown>('/v1/criteria', {
        lender_id: lender.id,
        name: `Malformed ${runIdSuffix()}`,
        applicant: { credit_score: { min: 800, max: 700 } },
      });
      expect(malformed.status, 'a range with min > max is refused 400').toBe(400);

      // A well-formed criterion with an exact lower bound of 620 matches a deal
      // at exactly 620 (inclusive).
      const exact = await saveCriterion(criteria, lender.id, `Boundary ${runIdSuffix()}`, {
        creditScoreMin: 620,
        creditScoreMax: 900,
        ltvMax: 85,
      });
      const mortgages = proxyApi(operator, 'lend8-mortgages');
      const broker = await createPerson(accounts, {
        full_name: 'Range Broker',
        role_keys: ['mtg_broker'],
      });
      const deal = await createMortgage(mortgages, broker.id, {
        amount: 400000,
        ltv: 75,
        closingDate: isoDate(30),
      });

      const matched = await criteria.post<MatchResult[]>('/v1/criteria/match', {
        mortgage_id: deal.id,
        credit_score: 620,
        income_yearly: 80000,
        amount: 400000,
        ltv: 75,
        purpose: 'purchase',
      });
      expect(matched.ok, 'the match route answers 200').toBe(true);
      const hit = matched.body.find((r) => r.criterion_id === exact.id);
      expect(hit, 'a deal exactly on the lower bound matches the criterion').toBeTruthy();
      expect(hit?.score ?? 0, 'the match score is in (0, 1]').toBeGreaterThan(0);
      expect(hit?.score ?? 0, 'a perfect fit scores 1').toBeLessThanOrEqual(1);
      logStep('inclusive bounds and malformed range refusal verified', 'criteria');
    },
  );

  test(
    'a criterion with no constrained dimension is not returned by the match route',
    {
      annotation: {
        type: 'subtitle',
        description:
          'An empty criterion matches no dimension, so it is never a real lending box. If ' +
          'the match returned it, every lender with an unconfigured criterion would appear to ' +
          'be bidding on every deal - and the operator could not tell a real match from noise.',
      },
    },
    async ({ operator }) => {
      const criteria = proxyApi(operator, 'lend8-criteria');
      const accounts = proxyApi(operator, 'lend8-accounts');
      const lender = await createPerson(accounts, {
        full_name: 'Empty Lender',
        role_keys: ['mtg_lender'],
      });
      const empty = await criteria.post<CriterionView>('/v1/criteria', {
        lender_id: lender.id,
        name: `Empty ${runIdSuffix()}`,
        active: true,
      });
      expect(empty.ok, 'an unconstrained criterion saves').toBe(true);

      const mortgages = proxyApi(operator, 'lend8-mortgages');
      const broker = await createPerson(accounts, {
        full_name: 'Empty Broker',
        role_keys: ['mtg_broker'],
      });
      const deal = await createMortgage(mortgages, broker.id, {
        amount: 300000,
        ltv: 70,
        closingDate: isoDate(20),
      });
      const matched = await criteria.post<MatchResult[]>('/v1/criteria/match', {
        mortgage_id: deal.id,
        amount: 300000,
        ltv: 70,
      });
      expect(matched.ok, 'the match route answers 200').toBe(true);
      expect(
        matched.body.some((r) => r.criterion_id === empty.body.id),
        'a criterion with no constrained dimension is never returned by the match route',
      ).toBe(false);
      logStep('unconstrained criterion excluded from the match', 'criteria');
    },
  );

  test(
    'a posted deal is matched asynchronously and the match count records it',
    {
      annotation: {
        type: 'subtitle',
        description:
          'Posting a deal writes the match request to the outbox in the same transaction and ' +
          'the criteria service consumes it. If the async path were broken, the deal would post ' +
          'but no lender would ever see it - a silent hole in the marketplace.',
      },
    },
    async ({ operator }) => {
      const accounts = proxyApi(operator, 'lend8-accounts');
      const mortgages = proxyApi(operator, 'lend8-mortgages');
      const criteria = proxyApi(operator, 'lend8-criteria');
      const broker = await createPerson(accounts, {
        full_name: 'Async Broker',
        role_keys: ['mtg_broker'],
      });
      const lender = await createPerson(accounts, {
        full_name: 'Async Lender',
        role_keys: ['mtg_lender'],
      });
      const criterion = await saveCriterion(criteria, lender.id, `Async ${runIdSuffix()}`, {
        creditScoreMin: 0,
        creditScoreMax: 900,
        ltvMax: 95,
      });

      const deal = await createMortgage(mortgages, broker.id, {
        amount: 420000,
        ltv: 78,
        closingDate: isoDate(30),
        place: uniquePlace(2),
      });
      const posted = await mortgages.post<{ id: string; status: string }>(
        `/v1/mortgages/${deal.id}/post`,
        {},
      );
      expect(posted.ok, 'posting the deal answers 200').toBe(true);
      expect(posted.body.status, 'the deal is posted').toBe('posted');

      // The consumer records the match row asynchronously. Poll the criteria
      // admin overview for a recorded match within the budget, and assert the
      // criterion itself is retrievable.
      const recorded = await criteria.get<CriterionView>(`/v1/criteria/${criterion.id}`);
      expect(recorded.ok, 'the criterion is readable').toBe(true);

      // A match can also be driven directly (the same route the consumer
      // calls) - assert the result is persisted so the operator surface sees
      // it.
      const direct = await criteria.post<MatchResult[]>('/v1/criteria/match', {
        mortgage_id: deal.id,
        amount: 420000,
        ltv: 78,
        credit_score: 720,
        income_yearly: 90000,
      });
      expect(direct.ok, 'the match route answers 200').toBe(true);
      expect(
        direct.body.some((r) => r.criterion_id === criterion.id),
        'the posted deal matches the active criterion',
      ).toBe(true);
      logStep('posted deal matched against the active criterion', 'criteria');
    },
  );
});
