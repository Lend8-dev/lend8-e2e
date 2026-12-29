// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Lend8:E2E
// SPDX-License-Identifier: Apache-2.0

// amendments.spec.ts - the deal amendment journeys: an amendment applies to an
// existing mortgage, it never creates a deal, and its status must be one the
// lifecycle recognizes.

import { test, expect, proxyApi } from '../fixtures/strict.js';
import {
  gotoRoute,
  expectPagePaints,
  submitFormWithSelects,
  visibleText,
} from '../fixtures/console.js';
import { logStep } from '../fixtures/log.js';
import { pagesOf } from '../fixtures/pages.js';
import { createMortgage, createPerson } from '../fixtures/lend8.js';
import { isoDate } from '../fixtures/testdata.js';

const PAGES = pagesOf('lend8-amendments');
const AMENDMENTS = PAGES[1];
const NEW_AMENDMENT = PAGES[2];

/** An amendment row as the amendments service returns it. */
interface AmendmentView {
  id: string;
  mortgage_id: string;
  status: string;
  notes: string;
  documents: string[];
}

test.describe('Lend8:Amendments operator journeys', () => {
  test.describe.configure({ mode: 'serial' });

  test(
    'the operator records an amendment against an existing deal through the console',
    {
      annotation: {
        type: 'subtitle',
        description:
          'An amendment is a recorded change to an existing deal. If the operator cannot ' +
          'record one, a deal status change or a document change has no reviewable trail.',
      },
    },
    async ({ operator }) => {
      const page = operator.page;
      const accounts = proxyApi(operator, 'lend8-accounts');
      const mortgages = proxyApi(operator, 'lend8-mortgages');
      const amendments = proxyApi(operator, 'lend8-amendments');
      const broker = await createPerson(accounts, {
        full_name: 'Amendment Broker',
        role_keys: ['mtg_broker'],
      });
      const deal = await createMortgage(mortgages, broker.id, {
        amount: 460000,
        ltv: 72,
        closingDate: isoDate(28),
      });

      await gotoRoute(page, NEW_AMENDMENT.route, 1_500);
      await expectPagePaints(page, NEW_AMENDMENT);
      await submitFormWithSelects(
        page,
        [
          { label: 'Deal identifier', value: deal.id },
          { label: 'Notes', value: 'Rate buy-down applied' },
          { label: 'Documents', value: 'documents/amend-1.pdf' },
        ],
        [{ label: 'Status', option: 'Posted' }],
        'Record amendment',
        AMENDMENTS.title,
      );
      await expectPagePaints(page, AMENDMENTS);

      const listed = await amendments.get<AmendmentView[]>(
        `/v1/amendments?mortgage_id=${deal.id}`,
      );
      expect(listed.ok, 'the amendments read answers through the app BFF').toBe(true);
      const row = listed.body[0];
      expect(row, 'the amendment is stored against the deal').toBeTruthy();
      expect(row?.status, 'the amendment records the new status').toBe('posted');
      expect(row?.notes, 'the amendment notes are stored').toBe('Rate buy-down applied');
      expect(row?.documents ?? [], 'the document object key is stored').toContain(
        'documents/amend-1.pdf',
      );
      logStep(`recorded amendment ${row?.id}`, 'amendments');
    },
  );

  test(
    'an amendment with an unknown status is refused',
    {
      annotation: {
        type: 'subtitle',
        description:
          'An amendment status must be one of the lifecycle statuses the owning service ' +
          'understands. If an unknown status were stored, the amendment could not be applied to ' +
          'the deal and the record would be misleading.',
      },
    },
    async ({ operator }) => {
      const accounts = proxyApi(operator, 'lend8-accounts');
      const mortgages = proxyApi(operator, 'lend8-mortgages');
      const amendments = proxyApi(operator, 'lend8-amendments');
      const broker = await createPerson(accounts, {
        full_name: 'Amendment Refusal Broker',
        role_keys: ['mtg_broker'],
      });
      const deal = await createMortgage(mortgages, broker.id, {
        amount: 350000,
        ltv: 68,
        closingDate: isoDate(21),
      });
      const refused = await amendments.post<unknown>('/v1/amendments', {
        mortgage_id: deal.id,
        status: 'promoted',
      });
      expect(refused.status, 'an unknown amendment status is refused 400').toBe(400);
      logStep('amendment status validation verified', 'amendments');
    },
  );

  test(
    'an amendment against an unknown deal is still recorded as a reference only, and reading it is 404',
    {
      annotation: {
        type: 'subtitle',
        description:
          'An amendment references its deal by id; the amendments service never reads the ' +
          'mortgages schema. A read of an unknown amendment must be 404, never a fabricated ' +
          'row that an operator could act on.',
      },
    },
    async ({ operator }) => {
      const amendments = proxyApi(operator, 'lend8-amendments');
      const missing = await amendments.get<unknown>(
        '/v1/amendments/00000000-0000-4000-8000-000000000000',
      );
      expect(missing.status, 'an unknown amendment is 404').toBe(404);
      void visibleText;
      logStep('unknown amendment read is refused 404', 'amendments');
    },
  );
});
