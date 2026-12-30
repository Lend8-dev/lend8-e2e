// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Lend8:E2E
// SPDX-License-Identifier: Apache-2.0

// tests/global-setup.ts - runs ONCE before all test files.
//
// Platform setup for the Lend8 vertical, entirely through the sentin8-cli
// binary + the platform admin APIs (no Dash browser flows - Dash coverage lives
// in the platform's own suite):
//
//   1. CLI sign-in (Lend8 Operator, a platform operator) via headless device
//      flow.
//   2. The Lend8 schema + enrollment: `vertical init` creates the `lend8`
//      database and applies every service's SQL migration; `vertical enroll`
//      registers the seven lend8 services and the two apps in the system env
//      (scopes, admin UI, policies, schedules, event triggers, app listings).
//   3. Tenant org + prod env via `sys org create` / `sys env create`. Enroll
//      runs BEFORE the env creation: sys copies every platform-origin Shield
//      policy set into a new tenant env at creation, so a late enroll would
//      leave the env with no `scope-mirror` set and Shield would deny every
//      request fail-closed.
//   4. lend8:accounts, lend8:mortgages, lend8:offers, lend8:criteria,
//      lend8:amendments, lend8:sharing, lend8:messaging enabled on the tenant
//      env (one enable event each).
//   5. The Lend8:Admin console and the Lend8 product app installed from their
//      store listings.
//   6. The staff operator account created in the tenant's Auth env and joined
//      to the two groups the console session needs: `sentin8:env:admins` and
//      the console instance group `sentin8:app:{admin_instance_id}`.
//   7. The broker persona created in the tenant Auth env and joined to the
//      product instance group `sentin8:app:{product_instance_id}`.
//
// The resulting org/env/hostname data is written to .tmp/test-meta.json and read
// by every spec (fixtures/state.ts). The specs then drive ONLY the two apps
// through a real browser and the BFF proxy.

import { join } from 'node:path';
import {
  platformDomain,
  suiteOrgSlug,
  suiteEnvSlug,
  adminAppSlug,
  productAppSlug,
  orgDomain,
  bffUrl,
} from '../fixtures/env.js';
import {
  runCli,
  cliSignIn,
  cliRefreshToken,
  cliCall,
  cliCallSettled,
  cliDoSettled,
  assertCliOk,
  jsonObj,
  extractId,
  lend8RepoDirs,
  verticalInit,
  verticalEnroll,
} from '../fixtures/cli.js';
import { logStep } from '../fixtures/log.js';
import { writeMeta, type TestMeta } from '../fixtures/state.js';
import { treeRoot } from '../fixtures/env.js';
import { ensureTenantWarm } from '../fixtures/warmup.js';
// Engine: persist ONE run id for the whole run (global setup + every worker read
// the same value), run the preflight guards (no-backdoor, subtitle coverage)
// BEFORE any test executes, and hold the fleet lock for the run.
import { writeRunId } from '@sentin8/e2e-engine/run-id';
import {
  assertNoBackdoor,
  assertSubtitles,
  type FleetLock,
} from '@sentin8/e2e-engine/guards';
import { takeFleetLockWaiting } from '../fixtures/lock.js';

const OPERATOR_PASSWORD = 'E2E-Operator-Passw0rd!';
const BROKER_PASSWORD = 'E2E-Broker-Passw0rd!';

/** The Lend8 vertical services enabled on the tenant env (the service flags). */
const LEND8_SERVICES = [
  'lend8:accounts',
  'lend8:mortgages',
  'lend8:offers',
  'lend8:criteria',
  'lend8:amendments',
  'lend8:sharing',
  'lend8:messaging',
];

let _done = false;
let fleetLock: FleetLock | undefined;

export async function globalSetup(): Promise<void> {
  if (_done) return;
  _done = true;

  // Persist a FRESH run id and use it for every run-scoped name below. The
  // engine's contract is "the global setup persists a fresh id and every
  // process reads it"; a module-level value would be a run behind and a re-run
  // would re-create an org whose slug already exists.
  const runId = writeRunId();
  const domain = platformDomain();
  const operator = {
    email: `lend8-operator+${runId}@ops.${domain}`,
    password: OPERATOR_PASSWORD,
  };
  const orgSlug = `${suiteOrgSlug()}${runId}`;
  const envSlug = suiteEnvSlug();
  const tenantDomain = orgDomain(orgSlug);

  // Integrity guards BEFORE any test executes: a spec that reaches a database
  // or a raw infra port, or one that explains no business consequence, fails
  // the run here rather than mid-scenario.
  assertNoBackdoor(join(process.cwd(), 'tests'));
  assertSubtitles(join(process.cwd(), 'tests'));
  // Then the fleet lock: one run per fleet, released at teardown. A lock left by
  // a killed run is reclaimed and a live peer holder is waited for (see
  // fixtures/lock.ts) - refusing outright would turn a concurrent suite into a
  // red exit for a run that never started.
  fleetLock = await takeFleetLockWaiting({
    treeRoot: treeRoot(),
    label: `lend8-e2e ${runId}`,
  });

  logStep(`[setup] lend8 e2e globalSetup start (run ${runId}, domain ${domain})`);

  // ── 1. CLI sign-in as the platform operator - headless device flow ──
  await cliSignIn(operator.email, operator.password);
  const who = await runCli(['whoami']);
  assertCliOk(who, 'globalSetup: CLI whoami after sign-in');
  const operatorSubject = /Subject:\s*([0-9a-f-]{36})/i.exec(who.stdout)?.[1] ?? '';
  if (!operatorSubject) {
    throw new Error(
      `globalSetup: could not parse operator Subject from whoami: ${who.stdout.slice(0, 200)}`,
    );
  }

  // ── 2. Vertical init + enroll (BEFORE the env creation) ──────────────
  const repos = lend8RepoDirs();
  if (repos.length === 0) {
    throw new Error(
      'globalSetup: no lend8 service repos found beside this suite ' +
        '(expected lend8-accounts, lend8-mortgages, ... with service-registration.json)',
    );
  }
  logStep(`[setup] vertical init/enroll over ${repos.length} repo dirs`);

  const init = await verticalInit(repos);
  if (init.exitCode !== 0) {
    // `vertical init` needs the services' built binaries (they print their SQL
    // migrations themselves). An actionable failure beats an opaque one.
    throw new Error(
      'globalSetup: `vertical init` failed - build the services first ' +
        `(\`make build\` at the lend8 group root):\n${(init.stderr || init.stdout).slice(0, 600)}`,
    );
  }
  assertCliOk(await verticalEnroll(repos), 'globalSetup: vertical enroll');

  // ── 3. Tenant org + prod env ─────────────────────────────────────────
  const org = await cliDoSettled('sys', 'org', 'create', {
    display_name: `Lend8 ${runId}`,
    name: orgSlug,
    slug: orgSlug,
    domain: tenantDomain,
  });
  assertCliOk(org, 'globalSetup: create Lend8 org');
  const orgId = extractId(org);
  if (!orgId) throw new Error('globalSetup: org create returned no id');
  logStep(`[setup] org created: ${orgId}`);

  // Provisioning barrier (the Flow-workflow grant window).
  assertCliOk(
    await cliCallSettled('sys', 'GET', `/v1/org/${orgId}`),
    'globalSetup: verify Lend8 org (provisioning barrier)',
  );

  // Refresh the CLI operator token - org creation assigns the org-admin role
  // asynchronously and the platform recomputes the scope set live at mint.
  await cliRefreshToken();
  logStep('[setup] CLI token refreshed with the org-admin closure');

  const env = await cliDoSettled('sys', 'env', 'create', {
    org_id: orgId,
    display_name: 'Prod',
    name: envSlug,
    slug: envSlug,
    env_type: 'production',
  });
  assertCliOk(env, 'globalSetup: create Lend8 prod env');
  const envId = extractId(env);
  if (!envId) throw new Error('globalSetup: env create returned no id');
  /** The env id as a non-optional string for nested closures. */
  const envIdStr: string = envId;
  logStep(`[setup] env created: ${envId}`);

  assertCliOk(
    await cliCallSettled('sys', 'GET', `/v1/env/${envId}`),
    'globalSetup: verify Lend8 prod env',
  );

  // ── 4. Enable the lend8 services on the tenant env ───────────────────
  // ONE enable event per service: the platform fans the event out and the
  // consuming service runs its env-init reaction asynchronously.
  for (const service of LEND8_SERVICES) {
    assertCliOk(
      await cliCall('sys', 'PUT', `/v1/env/${envId}/services`, {
        service,
        enabled: true,
        config: {},
      }),
      `globalSetup: enable ${service} on the tenant env`,
    );
    logStep(`[setup] enabled ${service}`);
  }

  // Grant the CLI operator the tenant env's ADMIN role: org creation makes her
  // an org-admin, but the vertical admin actions are gated by the env-admin
  // group the platform seeds, and its role carries the live vertical admin
  // scopes.
  const groups = await cliCall('auth', 'GET', '/v1/admin/groups', undefined, envId);
  assertCliOk(groups, 'globalSetup: list tenant auth groups');
  const groupsRoot = groups.json as
    | { groups?: Array<{ id: string; name: string }> }
    | Array<{ id: string; name: string }>;
  const groupItems = Array.isArray(groupsRoot) ? groupsRoot : (groupsRoot?.groups ?? []);
  const envAdmin = groupItems.find((g) => g.name === 'sentin8:env:admins');
  if (!envAdmin) {
    throw new Error(
      `globalSetup: sentin8:env:admins group not found in env ${envId} ` +
        `(have: ${groupItems.map((g) => g.name).join(', ')})`,
    );
  }
  assertCliOk(
    await cliCall(
      'auth',
      'POST',
      `/v1/admin/groups/${envAdmin.id}/members`,
      { user_id: operatorSubject },
      envId,
    ),
    'globalSetup: add operator to sentin8:env:admins',
  );
  await cliRefreshToken();
  logStep('[setup] operator -> sentin8:env:admins');

  // ── 5. Install the console and the product app from their listings ───
  const listings = await cliCall('app', 'GET', '/v1/app/store/listings');
  assertCliOk(listings, 'globalSetup: list app store listings');
  const listingItems =
    ((listings.json as { items?: Array<{ id: string; app_slug: string }> }).items ??
      (listings.json as Array<{ id: string; app_slug: string }>)) ?? [];
  const consoleSlug = adminAppSlug();
  const productSlug = productAppSlug();

  const listingIdOf = (slug: string): string => {
    const hit = listingItems.find((l) => l.app_slug === slug);
    if (!hit) {
      throw new Error(
        `globalSetup: ${slug} listing not found in store (${listingItems.length} listings) - ` +
          'did `vertical enroll` register the lend8 apps?',
      );
    }
    return hit.id;
  };

  // Both apps sign their people in at the tenant env's Auth host.
  const envAuthUrl = `https://auth.${envSlug}.${tenantDomain}`;

  /**
   * Find-or-install one app instance and resolve its application id.
   * A reused org already has its instances; a second `app setup` collides.
   */
  async function ensureAppInstance(
    slug: string,
    instanceName: string,
    allowSignup: boolean,
  ): Promise<{ instanceId: string; hostname: string; bffHostname: string }> {
    const hostname = `${slug}.${envSlug}.${tenantDomain}`;
    const bffHostname = new URL(bffUrl(slug, envSlug, orgSlug)).host;
    // The instance id is resolved through the app owner's operator surface:
    // `GET /v1/admin/instances?target_env_id=…` lists the env's instances
    // with their hostname (a row-action page on the app SDUI admin).
    //
    // NOT `sys /v1/app-instance/auth-mode`: that route is the M2M cross-tenant
    // surface (`require_m2m_cross_tenant` demands an `m2m` token or the
    // platform-admin scope `sentin8:sys:admin`), and the tenant operator signs
    // in through the device flow with the env/vertical admin scopes only - the
    // call answered 403 and the lookup read it as "no application_id", so the
    // setup failed right after a successful install. The operator list is the
    // correct surface for a tenant-scoped run.
    const lookup = async (): Promise<string> => {
      // `--env <env_id>` already sends `target_env_id`; adding it to the path
      // as well makes the query deserialize fail (duplicate field).
      const listed = await cliCall('app', 'GET', '/v1/admin/instances', undefined, envIdStr);
      if (listed.exitCode !== 0) {
        return '';
      }
      const rows = Array.isArray(listed.json)
        ? (listed.json as Array<{ id?: string; domain?: string }>)
        : [];
      const hit = rows.find((r) => (r.domain ?? '').toLowerCase() === hostname.toLowerCase());
      return hit?.id ?? '';
    };
    let instanceId = await lookup();
    if (!instanceId) {
      const install = await cliCall(
        'app',
        'POST',
        '/v1/app/setup',
        {
          listing_id: listingIdOf(slug),
          instance_name: instanceName,
          auth_url: envAuthUrl,
          allow_signup: allowSignup,
        },
        envId,
      );
      const installDetail = `${install.stderr}${install.stdout}`;
      if (install.exitCode !== 0 && !/duplicate key|already exists|conflict/i.exec(installDetail)) {
        assertCliOk(install, `globalSetup: install ${slug}`);
      }
      instanceId = await lookup();
      logStep(`[setup] installed ${slug} instance at ${hostname}`);
    } else {
      logStep(`[setup] ${slug} instance exists (${instanceId})`);
    }
    if (!instanceId) {
      throw new Error(
        `globalSetup: ${slug} instance has no application_id after install`,
      );
    }
    return { instanceId, hostname, bffHostname };
  }

  const adminInstance = await ensureAppInstance(consoleSlug, 'Lend8 Admin', false);
  const productInstance = await ensureAppInstance(productSlug, 'Lend8', true);
  logStep(
    `[setup] console instance: ${adminInstance.hostname} (id ${adminInstance.instanceId})`,
  );
  logStep(
    `[setup] product instance: ${productInstance.hostname} (id ${productInstance.instanceId})`,
  );

  // ── 6. Staff operator in the tenant Auth env ─────────────────────────
  // Staff users live in the env-scoped Auth env the console signs them in at.
  const operatorEmail = `lend8-operator@${tenantDomain}`;
  const created = await cliCall(
    'auth',
    'POST',
    '/v1/admin/users',
    {
      email: operatorEmail,
      first_name: 'Lend8',
      last_name: 'Operator',
      password: operator.password,
      group_ids: [],
    },
    envId,
  );
  let operatorUserId = '';
  if (created.exitCode === 0) {
    operatorUserId = jsonObj(created).id?.toString() ?? '';
  } else {
    const detail = `${created.stderr}${created.stdout}`;
    if (!/409|already/i.test(detail)) {
      assertCliOk(created, 'globalSetup: create the console operator');
    }
    const list = await cliCall('auth', 'GET', '/v1/admin/users?limit=200', undefined, envId);
    assertCliOk(list, 'globalSetup: list tenant auth users');
    const root = list.json as
      | { users?: Array<{ id: string; email: string }> }
      | Array<{ id: string; email: string }>;
    const users = Array.isArray(root) ? root : (root?.users ?? []);
    const hit = users.find((u) => u.email === operatorEmail);
    if (!hit) {
      throw new Error(
        `globalSetup: operator ${operatorEmail} reported a conflict but is not in the user list`,
      );
    }
    operatorUserId = hit.id;
  }
  if (!operatorUserId) {
    throw new Error('globalSetup: operator user id unresolved');
  }
  logStep(`[setup] operator account: ${operatorEmail} (${operatorUserId})`);

  /** Add a user to a named tenant-env group, finding the group by name. */
  async function joinGroup(userId: string, groupName: string, label: string): Promise<void> {
    const listed = await cliCall('auth', 'GET', '/v1/admin/groups', undefined, envId);
    assertCliOk(listed, `globalSetup: list tenant auth groups (${groupName})`);
    const root = listed.json as
      | { groups?: Array<{ id: string; name: string }> }
      | Array<{ id: string; name: string }>;
    const items = Array.isArray(root) ? root : (root?.groups ?? []);
    const hit = items.find((g) => g.name === groupName);
    if (!hit) {
      throw new Error(
        `globalSetup: group ${groupName} not found in env ${envId} ` +
          `(have: ${items.map((g) => g.name).join(', ')})`,
      );
    }
    assertCliOk(
      await cliCall('auth', 'POST', `/v1/admin/groups/${hit.id}/members`, { user_id: userId }, envId),
      `globalSetup: add ${label} to ${groupName}`,
    );
    logStep(`[setup] ${label} -> ${groupName}`);
  }

  // The operator needs the env-admin scopes (all vertical admin scopes nest
  // under sentin8:env:admin) AND membership in the console instance group
  // (the F-A app gate, whose role carries the listing's lend8 scopes).
  await joinGroup(operatorUserId, 'sentin8:env:admins', 'operator');
  await joinGroup(
    operatorUserId,
    `sentin8:app:${adminInstance.instanceId}`,
    'operator -> console instance group',
  );

  // ── 7. Broker persona in the tenant Auth env ─────────────────────────
  // The product app is customer-mode: the broker signs in with their own
  // identity and holds the instance group's listing scopes.
  const brokerEmail = `lend8-broker@${tenantDomain}`;
  const brokerPassword = BROKER_PASSWORD;
  const brokerCreated = await cliCall(
    'auth',
    'POST',
    '/v1/admin/users',
    {
      email: brokerEmail,
      first_name: 'Lend8',
      last_name: 'Broker',
      password: brokerPassword,
      group_ids: [],
    },
    envId,
  );
  let brokerUserId = '';
  if (brokerCreated.exitCode === 0) {
    brokerUserId = jsonObj(brokerCreated).id?.toString() ?? '';
  } else {
    const detail = `${brokerCreated.stderr}${brokerCreated.stdout}`;
    if (!/409|already/i.test(detail)) {
      assertCliOk(brokerCreated, 'globalSetup: create the broker persona');
    }
    const list = await cliCall('auth', 'GET', '/v1/admin/users?limit=200', undefined, envId);
    assertCliOk(list, 'globalSetup: list tenant auth users (broker)');
    const root = list.json as
      | { users?: Array<{ id: string; email: string }> }
      | Array<{ id: string; email: string }>;
    const users = Array.isArray(root) ? root : (root?.users ?? []);
    const hit = users.find((u) => u.email === brokerEmail);
    if (!hit) {
      throw new Error(
        `globalSetup: broker ${brokerEmail} reported a conflict but is not in the user list`,
      );
    }
    brokerUserId = hit.id;
  }
  if (!brokerUserId) {
    throw new Error('globalSetup: broker user id unresolved');
  }
  await joinGroup(
    brokerUserId,
    `sentin8:app:${productInstance.instanceId}`,
    'broker -> product instance group',
  );
  logStep(`[setup] broker account: ${brokerEmail} (${brokerUserId})`);

  // ── 8. Record the run meta and warm the tenant's TLS leaves ──────────
  const meta: TestMeta = {
    runId,
    domain,
    orgId,
    orgSlug,
    orgDomain: tenantDomain,
    envId,
    envSlug,
    adminAppHostname: adminInstance.hostname,
    adminBffHostname: adminInstance.bffHostname,
    appSlug: consoleSlug,
    adminInstanceId: adminInstance.instanceId,
    productAppHostname: productInstance.hostname,
    productBffHostname: productInstance.bffHostname,
    productAppSlug: productSlug,
    productInstanceId: productInstance.instanceId,
    operatorEmail,
    operatorPassword: operator.password,
    operatorUserId,
    broker: {
      email: brokerEmail,
      password: brokerPassword,
      userId: brokerUserId,
      // The broker's own person row is created by the broker through the
      // product app (the accounts service binds their Auth subject id).
      personId: brokerUserId,
    },
    lender: {
      email: `lend8-lender@${tenantDomain}`,
      password: BROKER_PASSWORD,
      userId: '',
      personId: '',
    },
  };
  writeMeta(meta);

  // The on-demand TLS leaves for the fresh tenant need to exist before the
  // first browser or proxied call touches them.
  await ensureTenantWarm(meta);

  logStep('[setup] lend8 e2e globalSetup complete - meta written (.tmp/test-meta.json)');
}

/** Release the fleet lock taken by the preflight guards (called at teardown). */
export function releaseFleetLock(): void {
  fleetLock?.release();
  fleetLock = undefined;
}

export default globalSetup;
