// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Lend8:E2E
// SPDX-License-Identifier: Apache-2.0

// messaging.spec.ts - the deal chat journeys: a message starts moderating, a
// moderator settles it to accepted or rejected, a rejected message hides its
// body, the receiver marks an accepted message seen, and the sent and received
// views expose the same row.

import { test, expect, proxyApi } from '../fixtures/strict.js';
import { gotoRoute, expectPagePaints, submitForm, visibleText } from '../fixtures/console.js';
import { logStep } from '../fixtures/log.js';
import { pagesOf } from '../fixtures/pages.js';
import { createMortgage, createPerson, type OfferView } from '../fixtures/lend8.js';
import { isoDate, runIdSuffix, uniquePlace } from '../fixtures/testdata.js';

const PAGES = pagesOf('lend8-messaging');
const MESSAGES = PAGES[1];
const NEW_MESSAGE = PAGES[2];

/** A message row as the messaging service returns it. */
interface MessageView {
  id: string;
  from_id: string;
  to_id: string;
  topic_id: string | null;
  status: string;
  message: string;
  documents: Array<{ file: string; description: string }>;
}

test.describe('Lend8:Messaging operator journeys', () => {
  test.describe.configure({ mode: 'serial' });

  test(
    'the operator sends a message through the console and it starts moderating',
    {
      annotation: {
        type: 'subtitle',
        description:
          'A chat message is one row with a sender and receiver view and starts moderating. ' +
          'If the operator cannot open a chat on a deal, the parties cannot discuss the deal ' +
          'inside the marketplace.',
      },
    },
    async ({ operator }) => {
      const page = operator.page;
      const accounts = proxyApi(operator, 'lend8-accounts');
      const mortgages = proxyApi(operator, 'lend8-mortgages');
      const messaging = proxyApi(operator, 'lend8-messaging');
      const broker = await createPerson(accounts, {
        full_name: 'Chat Broker',
        role_keys: ['mtg_broker'],
      });
      const lender = await createPerson(accounts, {
        full_name: 'Chat Lender',
        role_keys: ['mtg_lender'],
      });
      const deal = await createMortgage(mortgages, broker.id, {
        amount: 440000,
        ltv: 77,
        closingDate: isoDate(26),
        place: uniquePlace(4),
      });
      const body = `Can we discuss the appraisal? (${runIdSuffix()})`;

      await gotoRoute(page, NEW_MESSAGE.route, 1_500);
      await expectPagePaints(page, NEW_MESSAGE);
      await submitForm(
        page,
        [
          { label: 'Sender identifier', value: broker.id },
          { label: 'Receiver identifier', value: lender.id },
          { label: 'Deal identifier', value: deal.id },
          { label: 'Message', value: body },
        ],
        'Send message',
        MESSAGES.title,
      );
      await expectPagePaints(page, MESSAGES);

      const sent = await messaging.get<MessageView[]>(`/v1/messages/sent?person_id=${broker.id}`);
      expect(sent.ok, 'the sent view answers through the app BFF').toBe(true);
      const row = sent.body.find((m) => m.message === body);
      expect(row, 'the message is in the sender sent view').toBeTruthy();
      expect(row?.status, 'a new message starts moderating').toBe('moderating');

      const received = await messaging.get<MessageView[]>(
        `/v1/messages/received?person_id=${lender.id}`,
      );
      expect(
        received.body.some((m) => m.id === row?.id),
        'the same row appears in the receiver received view',
      ).toBe(true);
      logStep(`sent message ${row?.id} (moderating)`, 'messaging');
    },
  );

  test(
    'a moderator settles a message to accepted and the receiver marks it seen',
    {
      annotation: {
        type: 'subtitle',
        description:
          'Moderation settles a message to accepted or rejected and the receiver marks an ' +
          'accepted message seen. If the seen transition were allowed before acceptance, a ' +
          'message that was never cleared would look read by the receiver.',
      },
    },
    async ({ operator }) => {
      const accounts = proxyApi(operator, 'lend8-accounts');
      const messaging = proxyApi(operator, 'lend8-messaging');
      const from = await createPerson(accounts, {
        full_name: 'Moderation Sender',
        role_keys: ['mtg_broker'],
      });
      const to = await createPerson(accounts, {
        full_name: 'Moderation Receiver',
        role_keys: ['mtg_lender'],
      });
      const created = await messaging.post<MessageView>('/v1/messages', {
        from_id: from.id,
        to_id: to.id,
        message: 'Please confirm the rate hold.',
      });
      expect(created.ok, 'sending a message answers 200').toBe(true);
      expect(created.body.status, 'the message starts moderating').toBe('moderating');

      // A message that is not accepted cannot be marked seen (409).
      const premature = await messaging.post<unknown>(`/v1/messages/${created.body.id}/seen`, {});
      expect(premature.status, 'a moderating message cannot be marked seen (409)').toBe(409);

      const accepted = await messaging.post<MessageView>(
        `/v1/messages/${created.body.id}/moderate`,
        { status: 'accepted' },
      );
      expect(accepted.ok, 'the moderation answers 200').toBe(true);
      expect(accepted.body.status, 'the message is accepted').toBe('accepted');

      const seen = await messaging.post<MessageView>(`/v1/messages/${created.body.id}/seen`, {});
      expect(seen.ok, 'marking an accepted message seen answers 200').toBe(true);
      expect(seen.body.status, 'the message is seen').toBe('seen');

      // A moderated message cannot be moderated again (409).
      const again = await messaging.post<unknown>(
        `/v1/messages/${created.body.id}/moderate`,
        { status: 'rejected' },
      );
      expect(again.status, 'a settled message cannot be moderated again (409)').toBe(409);
      logStep(`moderated and marked message ${created.body.id} seen`, 'messaging');
    },
  );

  test(
    'a rejected message hides its body and the receiver view mirrors the state',
    {
      annotation: {
        type: 'subtitle',
        description:
          'A rejected message replaces its body with the moderator notice; the receiver must ' +
          'never see the rejected text. If the body stayed visible, moderation would be a label ' +
          'change with no real effect and unsafe content would remain readable.',
      },
    },
    async ({ operator }) => {
      const accounts = proxyApi(operator, 'lend8-accounts');
      const messaging = proxyApi(operator, 'lend8-messaging');
      const from = await createPerson(accounts, {
        full_name: 'Reject Sender',
        role_keys: ['mtg_broker'],
      });
      const to = await createPerson(accounts, {
        full_name: 'Reject Receiver',
        role_keys: ['mtg_lender'],
      });
      const secret = `Confidential terms ${runIdSuffix()}`;
      const created = await messaging.post<MessageView>('/v1/messages', {
        from_id: from.id,
        to_id: to.id,
        message: secret,
      });
      const rejected = await messaging.post<MessageView>(
        `/v1/messages/${created.body.id}/moderate`,
        { status: 'rejected' },
      );
      expect(rejected.ok, 'rejecting a message answers 200').toBe(true);
      expect(rejected.body.status, 'the message is rejected').toBe('rejected');
      expect(
        rejected.body.message.toLowerCase().includes('deleted by the moderator'),
        'the rejected body is replaced with the moderator notice',
      ).toBe(true);
      expect(rejected.body.message, 'the rejected body is not the original text').not.toBe(secret);

      const received = await messaging.get<MessageView[]>(
        `/v1/messages/received?person_id=${to.id}`,
      );
      const mirrored = received.body.find((m) => m.id === created.body.id);
      expect(mirrored, 'the receiver view carries the row').toBeTruthy();
      expect(mirrored?.status, 'the receiver view mirrors the rejected state').toBe('rejected');
      expect(mirrored?.message, 'the receiver view hides the rejected body').not.toBe(secret);
      void visibleText;
      void createMortgage;
      void ({} as OfferView);
      logStep('rejected message hid its body in the receiver view', 'messaging');
    },
  );

  test(
    'a message needs a distinct sender and receiver and a non-empty body, and an unknown message is 404',
    {
      annotation: {
        type: 'subtitle',
        description:
          'A chat message is between two distinct parties and carries text. If a message ' +
          'could be sent to the sender, the chat would be empty noise; an unknown message read ' +
          'must be 404, never a fabricated row.',
      },
    },
    async ({ operator }) => {
      const accounts = proxyApi(operator, 'lend8-accounts');
      const messaging = proxyApi(operator, 'lend8-messaging');
      const person = await createPerson(accounts, {
        full_name: 'Chat Validation Person',
        role_keys: ['mtg_broker'],
      });
      const self = await messaging.post<unknown>('/v1/messages', {
        from_id: person.id,
        to_id: person.id,
        message: 'Hello to myself',
      });
      expect(self.status, 'a message to the sender is refused 400').toBe(400);
      const empty = await messaging.post<unknown>('/v1/messages', {
        from_id: person.id,
        to_id: '00000000-0000-4000-8000-000000000001',
        message: '   ',
      });
      expect(empty.status, 'an empty message body is refused 400').toBe(400);
      const missing = await messaging.get<unknown>(
        '/v1/messages/00000000-0000-4000-8000-000000000000',
      );
      expect(missing.status, 'an unknown message is 404').toBe(404);
      logStep('message validation and not-found boundaries verified', 'messaging');
    },
  );
});
