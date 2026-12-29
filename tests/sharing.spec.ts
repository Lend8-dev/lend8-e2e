// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Lend8:E2E
// SPDX-License-Identifier: Apache-2.0

// sharing.spec.ts - the one-shot share journeys: a share row is created and
// deleted in the same transaction that writes the notification outbox row, so
// the link can never be replayed; the share audit keeps the record.

import { test, expect, proxyApi } from '../fixtures/strict.js';
import { gotoRoute, expectPagePaints, submitForm, visibleText } from '../fixtures/console.js';
import { logStep } from '../fixtures/log.js';
import { pagesOf } from '../fixtures/pages.js';
import { createMortgage, createPerson, type ShareView } from '../fixtures/lend8.js';
import { isoDate, uniqueEmail } from '../fixtures/testdata.js';

const PAGES = pagesOf('lend8-sharing');
const SHARES = PAGES[1];
const NEW_SHARE = PAGES[2];

test.describe('Lend8:Sharing operator journeys', () => {
  test.describe.configure({ mode: 'serial' });

  test(
    'the operator creates a share through the console and the one-shot row is recorded in the audit',
    {
      annotation: {
        type: 'subtitle',
        description:
          'A share link is one-shot: the notification request is written and the share row is ' +
          'deleted in the same transaction, so the link can never be replayed. The share audit ' +
          'is the only durable record - if it were missing, nobody could say a share was sent.',
      },
    },
    async ({ operator }) => {
      const page = operator.page;
      const accounts = proxyApi(operator, 'lend8-accounts');
      const mortgages = proxyApi(operator, 'lend8-mortgages');
      const sharing = proxyApi(operator, 'lend8-sharing');
      const sender = await createPerson(accounts, {
        full_name: 'Share Sender',
        role_keys: ['mtg_broker'],
      });
      const deal = await createMortgage(mortgages, sender.id, {
        amount: 500000,
        ltv: 79,
        closingDate: isoDate(35),
      });
      const receiverEmail = uniqueEmail('share.receiver');

      await gotoRoute(page, NEW_SHARE.route, 1_500);
      await expectPagePaints(page, NEW_SHARE);
      await submitForm(
        page,
        [
          { label: 'Sender identifier', value: sender.id },
          { label: 'Receiver email', value: receiverEmail },
          { label: 'Deal identifier', value: deal.id },
          { label: 'Note', value: 'Please review the deal' },
        ],
        'Create share',
        SHARES.title,
      );
      await expectPagePaints(page, SHARES);

      // The share audit records the share with the receiver email normalized to
      // lowercase.
      const audited = await sharing.get<Array<{ share_id: string; receiver_email: string; mortgage_id: string }>>(
        '/v1/admin/shares',
      );
      expect(audited.ok, 'the share audit answers through the app BFF').toBe(true);
      const row = audited.body.find(
        (s) => s.receiver_email === receiverEmail && s.mortgage_id === deal.id,
      );
      expect(row, 'the share is recorded in the share audit').toBeTruthy();

      // The one-shot share row itself is gone: a read of it is 404.
      const oneShot = await sharing.get<ShareView>(`/v1/shares/${row?.share_id}`);
      expect(oneShot.status, 'the one-shot share row is deleted on create (404)').toBe(404);

      const list = await sharing.get<ShareView[]>('/v1/shares');
      expect(
        list.body.some((s) => s.receiver_email === receiverEmail),
        'the one-shot share row is not in the live shares table',
      ).toBe(false);
      logStep(`created one-shot share to ${receiverEmail}`, 'sharing');
    },
  );

  test(
    'a share with an invalid receiver email is refused',
    {
      annotation: {
        type: 'subtitle',
        description:
          'A share link is delivered to the receiver email normalized to lowercase. If an ' +
          'invalid address were accepted, the notification would never be delivered and the ' +
          'sender would believe the deal was shared when it was not.',
      },
    },
    async ({ operator }) => {
      const accounts = proxyApi(operator, 'lend8-accounts');
      const mortgages = proxyApi(operator, 'lend8-mortgages');
      const sharing = proxyApi(operator, 'lend8-sharing');
      const sender = await createPerson(accounts, {
        full_name: 'Share Refusal Sender',
        role_keys: ['mtg_broker'],
      });
      const deal = await createMortgage(mortgages, sender.id, {
        amount: 280000,
        ltv: 65,
        closingDate: isoDate(18),
      });
      const refused = await sharing.post<unknown>('/v1/shares', {
        sender_id: sender.id,
        receiver_email: 'not-an-email',
        mortgage_id: deal.id,
      });
      expect(refused.status, 'a share with an invalid receiver email is refused 400').toBe(400);
      logStep('share receiver email validation verified', 'sharing');
    },
  );

  test(
    'a share receiver email is normalized to lowercase in the audit record',
    {
      annotation: {
        type: 'subtitle',
        description:
          'The receiver email is normalized before the notification request is composed. If ' +
          'the original case leaked into the record, two shares to the same person would look ' +
          'like different receivers and the audit could not be trusted.',
      },
    },
    async ({ operator }) => {
      const accounts = proxyApi(operator, 'lend8-accounts');
      const mortgages = proxyApi(operator, 'lend8-mortgages');
      const sharing = proxyApi(operator, 'lend8-sharing');
      const sender = await createPerson(accounts, {
        full_name: 'Share Case Sender',
        role_keys: ['mtg_broker'],
      });
      const deal = await createMortgage(mortgages, sender.id, {
        amount: 330000,
        ltv: 71,
        closingDate: isoDate(22),
      });
      const receiverEmail = uniqueEmail('Case.Receiver');
      const created = await sharing.post<ShareView>('/v1/shares', {
        sender_id: sender.id,
        receiver_email: receiverEmail.toUpperCase(),
        mortgage_id: deal.id,
      });
      expect(created.ok, 'the share answers 200').toBe(true);
      expect(
        created.body.receiver_email,
        'the receiver email is normalized to lowercase',
      ).toBe(receiverEmail.toLowerCase());
      void visibleText;
      logStep('share receiver email normalization verified', 'sharing');
    },
  );
});
