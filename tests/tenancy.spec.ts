// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Lend8:E2E
// SPDX-License-Identifier: Apache-2.0

// tenancy.spec.ts - the tenant boundary and the record-generic promise, proved
// from the operator surface.
//
// The tenant boundary: a signed-in session belongs to ONE tenant and ONE app
// instance. A session presented on another instance and a raw backend host
// fail closed.
//
// The record-generic promise: every criterion is a registry row, every lender
// is a person row, and a second lender with its own criterion is usable through
// the same surfaces with no code change.

import { test, expect, proxyApi } from '../fixtures/strict.js';
import { logStep } from '../fixtures/log.js';
import {
  createMortgage,
  createOffer,
  createPerson,
  saveCriterion,
  type CriterionView,
} from '../fixtures/lend8.js';
import { isoDate, runIdSuffix, uniquePlace } from '../fixtures/testdata.js';

test.describe('Lend8 tenant boundary and record genericity', () => {
  test.describe.configure({ mode: 'serial' });

  test(
    'a console session is not accepted by another app instance BFF',
    {
      annotation: {
        type: 'subtitle',
        description:
          'A BFF session belongs to the ONE app instance that created it. If a session could ' +
          'be presented to another instance, one tenant operator could read or act on another ' +
          "tenant's Lend8 services through a different app's proxy.",
      },
    },
    async ({ operator, meta }) => {
      const page = operator.page;
      // The platform BFF host for the tenant is NOT the console's instance BFF;
      // presenting the console session there must be refused rather than served.
      const otherBff = `https://bff.platform.${meta.envSlug}.${meta.orgDomain}`;
      const res = await page.request.get(
        `${otherBff}/proxy/lend8-mortgages/v1/admin/mortgages`,
        { failOnStatusCode: false },
      );
      const status = res.status();
      expect(
        status >= 400,
        `a console session presented to another app instance BFF must be refused (status ${status})`,
      ).toBe(true);
      logStep(`cross-instance session refused with HTTP ${status}`, 'tenancy');
    },
  );

  test(
    'the console session is rejected on the product app instance BFF',
    {
      annotation: {
        type: 'subtitle',
        description:
          'The console session is bound to the console instance. If the product app BFF ' +
          'accepted it, a staff operator could act as a broker through the customer app - the ' +
          'app-instance binding would be meaningless.',
      },
    },
    async ({ operator, meta }) => {
      const page = operator.page;
      const res = await page.request.get(
        `https://${meta.productBffHostname}/proxy/lend8-mortgages/v1/mortgages`,
        { failOnStatusCode: false },
      );
      expect(
        res.status() >= 400,
        `the console session must be refused by the product app BFF (status ${res.status()})`,
      ).toBe(true);
      logStep(`console session refused on the product app BFF (HTTP ${res.status()})`, 'tenancy');
    },
  );

  test(
    'a second lender with its own criterion is a registry row usable through the same surfaces with no code change',
    {
      annotation: {
        type: 'subtitle',
        description:
          'Every lender criterion is a registry row, not a code path. A second lender is a ' +
          'person row plus a criterion row, and a deal matches it through the same match route. ' +
          'If the product were hardwired to one lender, onboarding a new lender would require a ' +
          'release.',
      },
    },
    async ({ operator }) => {
      const accounts = proxyApi(operator, 'lend8-accounts');
      const mortgages = proxyApi(operator, 'lend8-mortgages');
      const criteria = proxyApi(operator, 'lend8-criteria');
      const offers = proxyApi(operator, 'lend8-offers');

      const suffix = runIdSuffix();
      const lender = await createPerson(accounts, {
        full_name: `Generic Lender ${suffix}`,
        role_keys: ['mtg_lender'],
      });
      const broker = await createPerson(accounts, {
        full_name: `Generic Broker ${suffix}`,
        role_keys: ['mtg_broker'],
      });

      // A second lender's criterion is a row; the console surfaces read it back.
      const criterion = await saveCriterion(criteria, lender.id, `Generic Box ${suffix}`, {
        creditScoreMin: 680,
        creditScoreMax: 900,
        ltvMax: 80,
      });
      const listed = await criteria.get<CriterionView[]>('/v1/criteria');
      expect(
        listed.body.some((c) => c.id === criterion.id && c.lender_id === lender.id),
        'the second lender criterion is a registry row',
      ).toBe(true);

      // A deal posted by the second broker matches the second lender's criterion
      // through the same route.
      const deal = await createMortgage(mortgages, broker.id, {
        amount: 375000,
        ltv: 76,
        closingDate: isoDate(29),
        place: uniquePlace(9),
      });
      await mortgages.post(`/v1/mortgages/${deal.id}/post`, {});
      const matched = await criteria.post<Array<{ criterion_id: string; score: number }>>(
        '/v1/criteria/match',
        {
          mortgage_id: deal.id,
          credit_score: 740,
          income_yearly: 95000,
          amount: 375000,
          ltv: 76,
        },
      );
      expect(matched.ok, 'the match route answers 200').toBe(true);
      expect(
        matched.body.some((r) => r.criterion_id === criterion.id),
        'the second lender criterion matches the posted deal',
      ).toBe(true);

      // The second lender posts an offer against the deal through the same offer
      // route.
      const offer = await createOffer(offers, deal.id, lender.id, broker.id, { netRate: 3.95 });
      expect(offer.status, 'the second lender offer starts active').toBe('active');
      logStep(`second lender ${lender.id} criterion and offer exercised end to end`, 'tenancy');
    },
  );

  test(
    'the environment a read operates on comes from the token, never the query string',
    {
      annotation: {
        type: 'subtitle',
        description:
          'Every lend8 table is row-level-secured on env_id, and the env_id is taken from the ' +
          'signed-in identity. If a caller could name another environment in the query string, ' +
          'the isolation guarantee of a multi-tenant marketplace would be a client claim.',
      },
    },
    async ({ operator }) => {
      const accounts = proxyApi(operator, 'lend8-accounts');
      const person = await createPerson(accounts, {
        full_name: 'Scoped Person',
        role_keys: ['mtg_broker'],
      });

      // Rows read through the app BFF are this env's; the person exists here.
      const listed = await accounts.get<Array<{ id: string; email: string }>>('/v1/persons');
      expect(
        listed.body.some((p) => p.id === person.id),
        'the person written in this env is readable in this env',
      ).toBe(true);

      // The lend8 read routes carry NO environment parameter: the env comes
      // from the token's claims and the RLS context set from them. A foreign
      // `target_env_id` in the query string is therefore not an override - it
      // is ignored, and the read still returns THIS env's rows.
      //
      // (An earlier assertion expected this read to be refused or to come back
      // empty. It was wrong: there is no env parameter to refuse, and an
      // ignored one proves the boundary holds rather than breaking it. The
      // dangerous outcome would be a read that returned the OTHER env's rows.)
      const page = operator.page;
      const foreignEnv = '00000000-0000-0000-0000-0000000000ff';
      const res = await page.request.get(
        `${operator.bff}/proxy/lend8-accounts/v1/persons?target_env_id=${foreignEnv}`,
        { failOnStatusCode: false },
      );
      if (res.ok()) {
        const body = (await res.json()) as unknown;
        const rows = Array.isArray(body) ? (body as Array<{ id?: string }>) : [];
        // Whatever comes back is THIS env's data: the query string cannot
        // narrow or widen the tenant.
        expect(
          rows.some((r) => r.id === person.id),
          'a foreign env query param is ignored - the read stays in the token env',
        ).toBe(true);
      } else {
        // A refusal is also an acceptable boundary (an implementation may
        // reject the unknown parameter outright); what is never acceptable is
        // a 200 carrying another environment's rows.
        expect(res.status() >= 400, `an env-parameter read is refused (status ${res.status()})`).toBe(
          true,
        );
      }
      logStep('tenant env comes from the token, not the query string', 'tenancy');
    },
  );
});
