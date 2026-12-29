// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Lend8:E2E
// SPDX-License-Identifier: Apache-2.0

// fixtures/state.ts - the run's shared meta (written by global-setup, read by
// every spec), backed by the engine's atomic StateStore.
//
// The engine owns the persistence contract (atomic write, no empty value
// overwrites an earlier hand-off, a loud failure naming the producer when a key
// is absent). This module declares the Lend8 shape and keeps typed accessors on
// top.

import { join } from 'node:path';
import { StateStore } from '@sentin8/e2e-engine/state';

/** One broker or lender persona the run created. */
export interface PersonaMeta {
  email: string;
  password: string;
  userId: string;
  /** The accounts person row id for this persona (their own record). */
  personId: string;
}

/** The tenant, app-instance and operator facts global setup records. */
export interface TestMeta {
  runId: string;
  domain: string;
  orgId: string;
  orgSlug: string;
  orgDomain: string;
  envId: string;
  envSlug: string;
  /** The console app instance hostname (e.g. lend8-admin.prod.org.dom). */
  adminAppHostname: string;
  /** The console instance's BFF proxy hostname (`bff.` prefix). */
  adminBffHostname: string;
  /** The console listing slug. */
  appSlug: string;
  /** The console app instance id. */
  adminInstanceId: string;
  /** The product app instance hostname. */
  productAppHostname: string;
  /** The product app's BFF proxy hostname (`bff.` prefix). */
  productBffHostname: string;
  /** The product app listing slug. */
  productAppSlug: string;
  /** The product app instance id. */
  productInstanceId: string;
  /** The signed-in staff operator's email. */
  operatorEmail: string;
  /** The operator's password. */
  operatorPassword: string;
  /** The operator's Auth subject id. */
  operatorUserId: string;
  /** The broker persona the app journeys act as. */
  broker: PersonaMeta;
  /** The lender persona the app journeys act as. */
  lender: PersonaMeta;
}

/** The one shared store for this run (`.tmp/test-meta.json` under the suite cwd). */
export const state = new StateStore(join(process.cwd(), '.tmp', 'test-meta.json'));

/** Persist the whole meta record (called once, from the global setup). */
export function writeMeta(meta: TestMeta): void {
  state.save(meta);
}

/**
 * Read the recorded meta (the global setup must run first - Playwright does
 * this by default). An out-of-order run surfaces inside the spec that reads a
 * missing field, never a silent undefined.
 */
export function loadMeta(): TestMeta {
  return state.load() as unknown as TestMeta;
}
