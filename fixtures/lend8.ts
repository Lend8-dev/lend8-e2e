// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Lend8:E2E
// SPDX-License-Identifier: Apache-2.0

// fixtures/lend8.ts - the Lend8 record shapes and proxied arrangement helpers.
//
// The suite arranges its fixtures through the app's own BFF proxy (the same
// `/proxy/lend8-*` path, cookie and CSRF header the console uses) - never a
// direct service host. These helpers keep the payload shapes in one place so a
// field rename in a service surfaces at one line instead of in every spec.

import type { ProxiedApi } from '@sentin8/e2e-engine/proxied-api';
import { proxyApi } from './strict.js';
import type { AuthSession } from '@sentin8/e2e-engine/session';
import { uniqueEmail, uniquePlace } from './testdata.js';

/** A person record as the accounts service returns it. */
export interface PersonView {
  id: string;
  full_name: string;
  email: string;
  status: string;
  role_keys: string[];
  claim_environments: string[];
}

/** A licence record as the accounts service returns it. */
export interface LicenceView {
  id: string;
  person_id: string;
  role: string;
  business: string;
  licence_number: string;
  active: boolean;
}

/** A mortgage deal as the mortgages service returns it. */
export interface MortgageView {
  id: string;
  broker_id: string;
  status: string;
  amount: number;
  ltv: number;
  province: string;
  municipality: string;
  closing_date: string;
  offer_count: number;
  match_count: number;
}

/** A criterion as the criteria service returns it. */
export interface CriterionView {
  id: string;
  lender_id: string;
  name: string;
  active: boolean;
}

/** An offer as the offers service returns it. */
export interface OfferView {
  id: string;
  mortgage_id: string;
  lender_id: string;
  broker_id: string;
  status: string;
  rates: { interest: number | null; net: number | null };
}

/** A share as the sharing service returns it. */
export interface ShareView {
  id: string;
  sender_id: string;
  receiver_email: string;
  mortgage_id: string;
}

/**
 * Record a person through the accounts service (idempotent on email).
 *
 * The email is unique per run so a re-run never collides with an earlier run's
 * person. `full_name` must be at least three characters.
 */
export async function createPerson(
  api: ProxiedApi,
  opts: { full_name: string; role_keys: string[]; email?: string },
): Promise<PersonView> {
  const res = await api.post<PersonView>('/v1/persons', {
    full_name: opts.full_name,
    email: opts.email ?? uniqueEmail(opts.full_name.toLowerCase().replace(/\s+/g, '.')),
    role_keys: opts.role_keys,
    claim_environments: ['ca_prod'],
  });
  if (!res.ok) {
    throw new Error(
      `createPerson failed (HTTP ${res.status}): ${JSON.stringify(res.body).slice(0, 300)}`,
    );
  }
  return res.body;
}

/** Record a licence for a person. */
export async function createLicence(
  api: ProxiedApi,
  personId: string,
  role: string,
  licenceNumber: string,
): Promise<LicenceView> {
  const res = await api.post<LicenceView>('/v1/licences', {
    person_id: personId,
    role,
    business: 'Lend8 E2E Brokerage',
    lender_type: role === 'mtg_lender' ? 'financial_institution' : null,
    licence_number: licenceNumber,
  });
  if (!res.ok) {
    throw new Error(
      `createLicence failed (HTTP ${res.status}): ${JSON.stringify(res.body).slice(0, 300)}`,
    );
  }
  return res.body;
}

/**
 * Create a draft mortgage deal.
 *
 * `closing_date` is a `date-time` on the API (`chrono::DateTime<Utc>`), so a
 * bare `YYYY-MM-DD` calendar date is refused 422 `premature end of input` -
 * the helper widens a bare date to an RFC 3339 timestamp at the boundary. The
 * console FORM is the other contract: the service accepts `YYYY-MM-DD` there.
 */
export async function createMortgage(
  api: ProxiedApi,
  brokerId: string,
  opts: { amount: number; ltv: number; closingDate: string; place?: string },
): Promise<MortgageView> {
  const place = opts.place ?? uniquePlace();
  const closing = /^\d{4}-\d{2}-\d{2}$/.test(opts.closingDate)
    ? `${opts.closingDate}T00:00:00Z`
    : opts.closingDate;
  const res = await api.post<MortgageView>('/v1/mortgages', {
    broker_id: brokerId,
    closing_date: closing,
    amount: opts.amount,
    ltv: opts.ltv,
    province: 'ON',
    municipality: place,
  });
  if (!res.ok) {
    throw new Error(
      `createMortgage failed (HTTP ${res.status}): ${JSON.stringify(res.body).slice(0, 300)}`,
    );
  }
  return res.body;
}

/** Save a criterion (idempotent on lender + name). */
export async function saveCriterion(
  api: ProxiedApi,
  lenderId: string,
  name: string,
  opts: { creditScoreMin?: number; creditScoreMax?: number; ltvMax?: number } = {},
): Promise<CriterionView> {
  const res = await api.post<CriterionView>('/v1/criteria', {
    lender_id: lenderId,
    name,
    active: true,
    applicant: {
      credit_score: { min: opts.creditScoreMin ?? 0, max: opts.creditScoreMax ?? 900 },
      income_yearly: { min: 0, max: 10_000_000 },
      residency_status: [],
      income_type: [],
      gds: { min: null, max: null },
      tds: { min: null, max: null },
    },
    financing: {
      requested_mortgage: {
        amount: { min: 0, max: 100_000_000 },
        ltv: { min: 0, max: opts.ltvMax ?? 95 },
        purpose: [],
        type: [],
        mortgage_charge: [],
        mortgage_charge_type: [],
        collateral_charge: [],
      },
    },
    property: {
      value: { min: 0, max: 100_000_000 },
      type: [],
      address: [],
      property_usage: [],
      features: [],
      living_space: { min: null, max: null },
      lot_size: { min: null, max: null },
    },
  });
  if (!res.ok) {
    throw new Error(
      `saveCriterion failed (HTTP ${res.status}): ${JSON.stringify(res.body).slice(0, 300)}`,
    );
  }
  return res.body;
}

/** Post a lender offer against a deal. */
export async function createOffer(
  api: ProxiedApi,
  mortgageId: string,
  lenderId: string,
  brokerId: string,
  opts: { netRate?: number; termYears?: number } = {},
): Promise<OfferView> {
  const res = await api.post<OfferView>('/v1/offers', {
    mortgage_id: mortgageId,
    lender_id: lenderId,
    broker_id: brokerId,
    rates: { interest: opts.netRate ?? 4.5, net: opts.netRate ?? 4.25 },
    types: {
      term: opts.termYears ?? 5,
      rate_type: 'fixed',
      frequency: 'monthly',
      amortization: 25,
    },
  });
  if (!res.ok) {
    throw new Error(
      `createOffer failed (HTTP ${res.status}): ${JSON.stringify(res.body).slice(0, 300)}`,
    );
  }
  return res.body;
}

/** Poll until a predicate over an array read is true (bounded). */
export async function waitUntil<T>(
  check: () => Promise<T | undefined>,
  opts: { timeoutMs?: number; delayMs?: number; what: string },
): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const delayMs = opts.delayMs ?? 1_000;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const hit = await check();
    if (hit !== undefined) return hit;
    if (Date.now() > deadline) {
      throw new Error(`waitUntil timed out waiting for ${opts.what}`);
    }
    await new Promise((r) => setTimeout(r, delayMs));
  }
}

/** A proxied accounts/mortgages/offers/criteria client bundle for the operator. */
export function lend8Apis(session: AuthSession) {
  return {
    accounts: proxyApi(session, 'lend8-accounts'),
    mortgages: proxyApi(session, 'lend8-mortgages'),
    offers: proxyApi(session, 'lend8-offers'),
    criteria: proxyApi(session, 'lend8-criteria'),
    amendments: proxyApi(session, 'lend8-amendments'),
    sharing: proxyApi(session, 'lend8-sharing'),
    messaging: proxyApi(session, 'lend8-messaging'),
  };
}
