// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Lend8:E2E
// SPDX-License-Identifier: Apache-2.0

// fixtures/testdata.ts - the run's shared identifiers and payload builders.
//
// A run provisions a fresh tenant and its personas; the run id the engine
// persists distinguishes the run's identifiers from another run's, so the suite
// can re-run without a database reset. Every identifier below derives from that
// run id - none is a fixed literal.

import { currentRunId } from '@sentin8/e2e-engine/run-id';

/** The run id (the global setup persists it; every worker reads it). */
export function runId(): string {
  return currentRunId();
}

/** A numeric suffix derived from the run id, for unique small-range values. */
export function runIdSuffix(): number {
  const digits = runId().replace(/\D/g, '');
  const value = Number.parseInt(digits.slice(-6) || '0', 10);
  return value;
}

/**
 * A unique positive integer within `[min, max]` derived from the run id.
 *
 * A run id maps onto the range so a re-run picks a different value without a
 * fixed literal.
 */
export function uniqueInRange(min: number, max: number, salt = 0): number {
  const span = max - min + 1;
  const seed = (runIdSuffix() + salt * 7919) % span;
  return min + Math.abs(seed);
}

/**
 * A unique email address for this run, on the tenant's own domain.
 *
 * The accounts service normalises the email to lowercase and keys the record
 * on it, so a fresh run address never collides with an earlier run's person.
 */
export function uniqueEmail(local: string, domain = 'example.test'): string {
  return `${local}+${runIdSuffix()}@${domain}`;
}

/**
 * A `YYYY-MM-DD` date offset from today.
 *
 * Used for deal closing dates and expiry checks. Positive offsets are in the
 * future; negative offsets are in the past (a deal whose close passed).
 */
export function isoDate(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return d.toISOString().slice(0, 10);
}

/**
 * A unique municipality label for this run's deals and criteria.
 */
export function uniquePlace(salt = 0): string {
  return `Lend${runIdSuffix() % 1000}${salt}`;
}
