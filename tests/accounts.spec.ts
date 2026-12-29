// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Lend8:E2E
// SPDX-License-Identifier: Apache-2.0

// accounts.spec.ts - the accounts operator journeys: person records, licences
// and the registration status lifecycle, driven through the console and the
// BFF proxy.

import { test, expect, proxyApi } from '../fixtures/strict.js';
import {
  gotoRoute,
  expectPagePaints,
  submitFormWithSelects,
  submitExpectingRefusal,
  visibleText,
} from '../fixtures/console.js';
import { logStep } from '../fixtures/log.js';
import { pagesOf } from '../fixtures/pages.js';
import { createLicence, createPerson, type LicenceView, type PersonView } from '../fixtures/lend8.js';
import { runIdSuffix, uniqueEmail } from '../fixtures/testdata.js';

const PAGES = pagesOf('lend8-accounts');
const PERSONS = PAGES[1];
const NEW_PERSON = PAGES[2];
const LICENCES = PAGES[3];
const NEW_LICENCE = PAGES[4];

test.describe('Lend8:Accounts operator journeys', () => {
  test.describe.configure({ mode: 'serial' });

  test(
    'the operator records a person through the console form and it appears in the registry',
    {
      annotation: {
        type: 'subtitle',
        description:
          'A person is keyed by email per environment and is the anchor of the marketplace.' +
          ' If the operator cannot record a person through the console, no broker or lender ' +
          'exists and no licence can be attached to anyone.',
      },
    },
    async ({ operator }) => {
      const page = operator.page;
      const api = proxyApi(operator, 'lend8-accounts');
      const email = uniqueEmail('console.person');
      const fullName = `Console Person ${runIdSuffix()}`;

      await gotoRoute(page, NEW_PERSON.route, 1_500);
      await expectPagePaints(page, NEW_PERSON);

      await submitFormWithSelects(
        page,
        [
          { label: 'Full name', value: fullName },
          { label: 'Email', value: email },
          { label: 'Role keys', value: 'mtg_broker' },
          { label: 'Claim environments', value: 'ca_prod' },
        ],
        [],
        'Record person',
        PERSONS.title,
      );
      await expectPagePaints(page, PERSONS);

      const listed = await api.get<PersonView[]>('/v1/admin/persons');
      expect(listed.ok, 'the admin persons list answers through the app BFF').toBe(true);
      const created = listed.body.find((p) => p.email === email);
      expect(created, `the recorded person ${email} is in the registry`).toBeTruthy();
      expect(created?.full_name, 'the recorded name is stored').toBe(fullName);
      expect(created?.role_keys ?? [], 'the broker role key is stored').toContain('mtg_broker');
      logStep(`recorded person ${email}`, 'accounts');
    },
  );

  test(
    'a repeat of the same email normalizes to lowercase and merges the role keys',
    {
      annotation: {
        type: 'subtitle',
        description:
          'The email is the person key and is normalized to lowercase, so "Ada@Example.com " ' +
          'and "ada@example.com" are one person. If a repeat created a second row, the same ' +
          'broker would exist twice and their licences would split between two records.',
      },
    },
    async ({ operator }) => {
      const api = proxyApi(operator, 'lend8-accounts');
      const email = uniqueEmail('repeat.person');
      const first = await createPerson(api, {
        full_name: 'Repeat Person',
        role_keys: ['mtg_broker'],
        email,
      });
      // The same address, uppercase and padded, plus a second role key.
      const res = await api.post<PersonView>('/v1/persons', {
        full_name: 'Repeat Person',
        email: ` ${email.toUpperCase()} `,
        role_keys: ['mtg_lender'],
      });
      expect(res.ok, 'a repeat upsert answers 200').toBe(true);
      expect(res.body.id, 'a repeat of the same email is the same person row').toBe(first.id);
      expect(res.body.email, 'the email is normalized to lowercase').toBe(email);
      expect(
        res.body.role_keys,
        'the repeat merges the role keys rather than replacing them',
      ).toEqual(expect.arrayContaining(['mtg_broker', 'mtg_lender']));
      logStep('repeat person upsert merged the role keys', 'accounts');
    },
  );

  test(
    'the person registration status moves through the lifecycle vocabulary',
    {
      annotation: {
        type: 'subtitle',
        description:
          'A person starts submitted and becomes registered when verified. A status ' +
          'transition that was not recorded, or a status outside the vocabulary, would leave ' +
          'the marketplace unable to tell a verified broker from an unverified one.',
      },
    },
    async ({ operator }) => {
      const api = proxyApi(operator, 'lend8-accounts');
      const person = await createPerson(api, {
        full_name: 'Status Person',
        role_keys: ['mtg_broker'],
      });
      expect(person.status, 'a new person starts submitted').toBe('submitted');

      const registered = await api.post<PersonView>(`/v1/persons/${person.id}/status`, {
        status: 'registered',
      });
      expect(registered.ok, 'the status change answers 200').toBe(true);
      expect(registered.body.status, 'the person is now registered').toBe('registered');

      const suspended = await api.post<PersonView>(`/v1/persons/${person.id}/status`, {
        status: 'suspended',
      });
      expect(suspended.body.status, 'the person can be suspended').toBe('suspended');

      const bad = await api.post<unknown>(`/v1/persons/${person.id}/status`, {
        status: 'promoted',
      });
      expect(bad.status, 'an unknown status is refused 400').toBe(400);
      logStep('person status lifecycle transitions verified', 'accounts');
    },
  );

  test(
    'the operator records a licence for a person and the console refuses an unknown role',
    {
      annotation: {
        type: 'subtitle',
        description:
          'A licence row is what lets a person act as a broker or a lender. If the console ' +
          'offered a role outside the vocabulary, the licence would be stored with a role the ' +
          'marketplace cannot interpret - or refused with an opaque error.',
      },
    },
    async ({ operator }) => {
      const page = operator.page;
      const api = proxyApi(operator, 'lend8-accounts');
      const person = await createPerson(api, {
        full_name: 'Licence Person',
        role_keys: ['mtg_lender'],
      });
      const licenceNumber = `LIC-${runIdSuffix()}`;

      await gotoRoute(page, NEW_LICENCE.route, 1_500);
      await expectPagePaints(page, NEW_LICENCE);
      await submitFormWithSelects(
        page,
        [
          { label: 'Person identifier', value: person.id },
          { label: 'Business name', value: 'Maple Lending Ltd' },
          { label: 'Lender type', value: 'financial_institution' },
          { label: 'Licence number', value: licenceNumber },
        ],
        [{ label: 'Role', option: 'Lender' }],
        'Record licence',
        LICENCES.title,
      );
      await expectPagePaints(page, LICENCES);
      const listText = await visibleText(page);
      expect(
        listText.toLowerCase().includes(licenceNumber.toLowerCase()),
        'the recorded licence renders on the licences page',
      ).toBe(true);

      const licences = await api.get<LicenceView[]>(`/v1/licences?person_id=${person.id}`);
      expect(licences.ok, 'the licences read answers through the app BFF').toBe(true);
      const row = licences.body.find((l) => l.licence_number === licenceNumber);
      expect(row, `the licence ${licenceNumber} is stored`).toBeTruthy();
      expect(row?.role, 'the licence carries the lender role').toBe('mtg_lender');
      expect(row?.active, 'a new licence is active').toBe(true);

      // An unknown role is refused by the API with 400.
      const refused = await api.post<unknown>('/v1/licences', {
        person_id: person.id,
        role: 'mtg_underwriter',
        licence_number: `LIC-BAD-${runIdSuffix()}`,
      });
      expect(refused.status, 'a licence role outside the vocabulary is refused 400').toBe(400);
      void createLicence;
      void submitExpectingRefusal;
      logStep(`recorded licence ${licenceNumber}`, 'accounts');
    },
  );

  test(
    'the console form refuses a person record with an invalid email',
    {
      annotation: {
        type: 'subtitle',
        description:
          'The email is the person key; an invalid address would create a record no valid ' +
          'contact can ever sign in with. The refusal must be visible in the form, not a silent ' +
          'failure that leaves the operator thinking the record was saved.',
      },
    },
    async ({ operator, strict }) => {
      const page = operator.page;
      strict.expectHttpFailure(/\/v1\/admin\/persons$/, 400);
      await gotoRoute(page, NEW_PERSON.route, 1_500);
      await expectPagePaints(page, NEW_PERSON);
      await submitExpectingRefusal(
        page,
        [
          { label: 'Full name', value: 'Invalid Email Person' },
          { label: 'Email', value: 'not-an-email' },
        ],
        'Record person',
        /email/i,
      );
      logStep('console refused a person with an invalid email', 'accounts');
    },
  );
});
