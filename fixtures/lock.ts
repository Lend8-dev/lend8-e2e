// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Lend8:E2E
// SPDX-License-Identifier: Apache-2.0

// fixtures/lock.ts - taking the fleet lock without tripping over a peer suite.
//
// The engine's `takeFleetLock` is a tree-local exclusive file
// (`.tmp/e2e/run.lock`) that every long-running battery on the tree shares, so
// one run cannot disturb another's tenants or rate-limit windows. Two behaviours
// there make a plain `runPreflightGuards` call exit 1 for reasons that are not
// test failures:
//
//   1. A run that is killed (Ctrl-C, a timeout, a crashed worker) never reaches
//      global teardown, so the lock file it created stays behind with a pid that
//      no longer exists. Every later run then refuses - naming a dead process -
//      until someone deletes the file by hand.
//   2. A peer vertical suite (`chain8-e2e`, `real8-e2e`, ...) legitimately holds
//      the lock for the minutes its run takes. Refusing to start is the engine's
//      documented choice (silently queueing would hide the holder), but the
//      operator who just ran `npm test` sees a red exit for a run that never
//      started.
//
// This module keeps the mutual exclusion and the loud naming, and adds the two
// missing behaviours: a lock whose holder pid is gone is reclaimed (logged), and
// a live holder is waited for on a bounded poll (logged once), failing with the
// engine's own error only when the wait budget runs out.

import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { takeFleetLock, type FleetLock } from '@sentin8/e2e-engine/guards';
import { logStep } from './log.js';

/** The holder record the engine writes into the lock file. */
export interface LockHolder {
  /** The label the holding run wrote (e.g. `chain8-e2e <runId>`). */
  label?: string;
  /** The pid that opened the lock file. */
  pid?: number;
  /** ISO timestamp the holder recorded. */
  startedAt?: string;
}

/** The lock file path for a tree root. */
export function fleetLockPath(treeRoot: string): string {
  return join(treeRoot, '.tmp', 'e2e', 'run.lock');
}

/** Read the lock holder, or `undefined` when the lock is free. */
export function readFleetLock(treeRoot: string): LockHolder | undefined {
  const path = fleetLockPath(treeRoot);
  if (!existsSync(path)) return undefined;
  try {
    return JSON.parse(readFileSync(path, 'utf-8')) as LockHolder;
  } catch {
    // A torn or empty file is still a held lock - report no holder details.
    return {};
  }
}

/**
 * Whether a pid is still running.
 *
 * `process.kill(pid, 0)` throws ESRCH when the pid is gone and EPERM when the
 * process exists but belongs to another user - the latter is alive.
 */
export function pidAlive(pid?: number): boolean {
  if (!pid || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Default wait budget (seconds) for a live peer holder; env-overridable. */
const DEFAULT_WAIT_S = 900;
const DEFAULT_POLL_MS = 2_000;

/**
 * Take the fleet lock, reclaiming a stale one and waiting for a live holder.
 *
 * @param options - The tree root, this run's label, and optional wait budget.
 * @returns The held lock (released at teardown, exactly as the engine's own).
 * @throws The engine's `EngineError` when a live holder still holds the lock
 *         after the wait budget, so the failure still names that holder.
 */
export async function takeFleetLockWaiting(options: {
  treeRoot: string;
  label: string;
  waitMs?: number;
  pollMs?: number;
}): Promise<FleetLock> {
  const waitMs =
    options.waitMs ?? Number.parseInt(process.env.LEND8_E2E_LOCK_WAIT_S ?? `${DEFAULT_WAIT_S}`, 10) * 1_000;
  const pollMs = options.pollMs ?? DEFAULT_POLL_MS;
  const deadline = Date.now() + Math.max(0, waitMs);
  let announced = false;

  for (;;) {
    const holder = readFleetLock(options.treeRoot);
    if (holder && holder.pid && !pidAlive(holder.pid)) {
      // A killed run never reached teardown: its lock is stale, not a holder.
      try {
        unlinkSync(fleetLockPath(options.treeRoot));
        logStep(
          `fleet lock: reclaimed a stale lock - holder ${holder.label ?? 'unknown'} (pid ${holder.pid}) is gone`,
          'guard',
        );
      } catch {
        // Another run reclaimed or replaced it between the read and the unlink;
        // retry the take below.
      }
      continue;
    }

    try {
      return takeFleetLock(options.treeRoot, options.label);
    } catch (err) {
      if (Date.now() >= deadline) {
        throw err;
      }
      if (!announced) {
        const since = holder?.startedAt ? ` since ${holder.startedAt}` : '';
        logStep(
          `fleet lock: waiting for ${holder?.label ?? 'another run'} (pid ${holder?.pid ?? '?'}${since}) - ` +
            'one run per fleet; set LEND8_E2E_LOCK_WAIT_S=0 to fail fast',
          'guard',
        );
        announced = true;
      }
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
  }
}
