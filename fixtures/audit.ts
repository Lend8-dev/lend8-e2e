// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Lend8:E2E
// SPDX-License-Identifier: Apache-2.0

// fixtures/audit.ts - read the platform's audit trail through Sentin8:Sys.
//
// Every Lend8 service drains its leaf `*.audit_journal` to `POST /v1/audit` on
// Sentin8:Sys. This fixture queries the Sys audit API with the operator token
// (`cliCall 'sys'`) - NEVER a direct database read, which the no-backdoor
// guard rejects.

import { cliCall, assertCliOk, type CliResult } from './cli.js';

/** One audit row as Sys returns it. */
export interface AuditRow {
  action: string;
  service?: string;
  target_resource_type?: string;
  target_resource_id?: string;
  actor_user_id?: string;
  env_id?: string;
  timestamp?: string;
}

/**
 * List audit rows for an env, optionally filtered by service / action.
 * Returns [] on any non-2xx so a spec can decide whether absence is a failure.
 */
export async function auditRows(
  envId: string,
  opts: { service?: string; actionContains?: string } = {},
): Promise<AuditRow[]> {
  const qs = new URLSearchParams();
  qs.set('limit', '200');
  if (opts.actionContains) qs.set('action', opts.actionContains);
  if (opts.service) qs.set('service', opts.service);
  const res: CliResult = await cliCall('sys', 'GET', `/v1/audit?${qs.toString()}`, undefined, envId);
  if (res.exitCode !== 0) return [];
  const body = res.json;
  if (Array.isArray(body)) return body as AuditRow[];
  const obj = body as { rows?: AuditRow[]; items?: AuditRow[] } | undefined;
  return obj?.rows ?? obj?.items ?? [];
}

/**
 * Poll until an audit row from `service` matching `actionContains` appears
 * (bounded), so a spec asserts the journal drained to Sys without a hard sleep.
 */
export async function waitForAudit(
  envId: string,
  service: string,
  actionContains: string,
  opts: { timeoutMs?: number; delayMs?: number } = {},
): Promise<AuditRow | undefined> {
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const delayMs = opts.delayMs ?? 1_500;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const rows = await auditRows(envId, { service });
    const hit = rows.find(
      (r) =>
        (r.action ?? '').toLowerCase().includes(actionContains.toLowerCase()) ||
        (r.target_resource_type ?? '').toLowerCase().includes(actionContains.toLowerCase()),
    );
    if (hit) return hit;
    if (Date.now() > deadline) return undefined;
    await new Promise((r) => setTimeout(r, delayMs));
  }
}

/** Assert an audited action drained to Sys (used as a positive assertion). */
export async function assertAudited(
  envId: string,
  service: string,
  actionContains: string,
): Promise<void> {
  const hit = await waitForAudit(envId, service, actionContains);
  if (!hit) {
    throw new Error(
      `no audit row from "${service}" matching "${actionContains}" for env ${envId} within the budget`,
    );
  }
}

export { assertCliOk };
