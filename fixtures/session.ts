// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Lend8:E2E
// SPDX-License-Identifier: Apache-2.0

// fixtures/session.ts - signing an operator or a broker into a Lend8 app.
//
// Neither app has a sign-in form of its own: the console's landing page offers
// "Staff Sign In" and the product app offers "Sign In". Both redirect through
// the BFF's `/auth/login` to the tenant Auth hosted sign-in, which is itself a
// Flutter app. So the browser is authenticated by driving Auth's page, and the
// sanctioned way to do that is Auth's own test bridge rather than the canvas:
// `window.sentin8TestSignIn(email, password)` fills the fields and submits
// through the same widget code a person's click would - the real two-step path
// (identify, then credential).
//
// Nothing here calls an API behind the app's back. The bridge is the Auth UI
// exposing the submit a user would perform; the session it produces is the
// session the app reads from its cookies.

import type { BrowserContext, Page } from '@playwright/test';
import { openSession, type AuthSession, type CredentialStep } from '@sentin8/e2e-engine/session';
import { ProxiedApi } from '@sentin8/e2e-engine/proxied-api';
import { appBffUrl, appUrl } from '@sentin8/e2e-engine/urls';
import { logStep } from '@sentin8/e2e-engine/log';
import type { TestMeta } from './state.js';

/**
 * The Lend8 services an app proxies through its BFF.
 *
 * The proxy path is `/proxy/{service}`, so a caller addresses the service leaf
 * (the dash form the apps' own BffApiClient uses).
 */
export const PROXY_SERVICES = [
  'lend8-accounts',
  'lend8-mortgages',
  'lend8-offers',
  'lend8-criteria',
  'lend8-amendments',
  'lend8-sharing',
  'lend8-messaging',
] as const;

/** One proxied Lend8 service leaf. */
export type ProxyService = (typeof PROXY_SERVICES)[number];

/** One persona global setup created in the tenant's Auth env. */
export interface Persona {
  email: string;
  password: string;
}

/** Wait until the browser context carries the BFF session cookie. */
async function hasBffSession(page: Page): Promise<boolean> {
  const cookies = await page.context().cookies().catch(() => []);
  return cookies.some((c) => c.name === 'bff-session' && c.value);
}

/**
 * Drive the hosted sign-in for an app's OAuth chain.
 *
 * `signInLabel` is the landing-page control the app renders ("Staff Sign In"
 * on the console, "Sign In" on the product app). The Auth hosted UI - and its
 * test bridge - only exists after that action redirects through the BFF's
 * OAuth chain, so the click is part of the credential step. Two legitimate
 * endings are handled: the Auth form renders and the bridge submits the
 * credentials, or a live Auth session completes the chain silently back at the
 * app.
 */
export function appCredentialStep(appOrigin: string, signInLabel: string): CredentialStep {
  return async (page: Page, persona) => {
    /** Click the sign-in control when the landing page is showing. */
    let lastClick = 0;
    const clickSignIn = async (): Promise<boolean> => {
      const button = page
        .getByRole('button', { name: signInLabel, exact: false })
        .first();
      const visible = await button
        .waitFor({ state: 'visible', timeout: 15_000 })
        .then(() => true)
        .catch(() => false);
      if (!visible) return false;
      if (Date.now() - lastClick < 20_000) return false;
      lastClick = Date.now();
      await button.click({ timeout: 15_000 }).catch(() => undefined);
      logStep(`sign-in: clicked "${signInLabel}" on ${appOrigin}`, 'session');
      return true;
    };

    await clickSignIn();

    const deadline = Date.now() + 180_000;
    let submitted = false;
    while (Date.now() < deadline) {
      const url = page.url();
      if (url.startsWith(appOrigin)) {
        if (await hasBffSession(page)) {
          logStep(`signed in: ${persona.email}`, 'session');
          return;
        }
        await clickSignIn();
      } else {
        // On the Auth origin: drive the form through its test bridge once the
        // page is ready. The bridge returns true only when it accepted the
        // submit, so false is simply "not ready yet".
        const accepted = await page
          .waitForFunction(
            ({ email, password }) => {
              const fn = (window as unknown as {
                sentin8TestSignIn?: (e: string, p: string) => boolean;
              }).sentin8TestSignIn;
              if (typeof fn !== 'function') return false;
              return fn(email, password) === true;
            },
            { email: persona.email, password: persona.password },
            { timeout: 3_000, polling: 300 },
          )
          .then(() => true)
          .catch(() => false);
        if (accepted) {
          submitted = true;
          logStep(`signed in: ${persona.email}`, 'session');
          break;
        }
      }
      await page.waitForTimeout(600);
    }

    if (submitted) {
      await page
        .waitForURL((u) => u.origin === new URL(appOrigin).origin, { timeout: 120_000 })
        .catch(() => {
          throw new Error(
            `sign-in did not return to the app; the page was still ${page.url()}`,
          );
        });
      return;
    }
    throw new Error(
      `sign-in did not complete for ${persona.email}; the page was ${page.url()}`,
    );
  };
}

/** Open the console session for an app slug + persona. */
async function openAppSession(
  context: BrowserContext,
  appSlug: string,
  envSlug: string,
  org: string,
  persona: Persona,
  signInLabel: string,
): Promise<AuthSession> {
  const origin = appUrl(appSlug, envSlug, org);
  return openSession(context, {
    appSlug,
    envSlug,
    org,
    persona,
    credentialStep: appCredentialStep(origin, signInLabel),
  });
}

/**
 * Open an authenticated console session for the recorded staff operator.
 *
 * Returns the engine's {@link AuthSession}: the page carrying the session
 * cookies, the BFF origin, and the headers a BFF mutation must carry.
 */
export function openOperatorSession(context: BrowserContext, meta: TestMeta): Promise<AuthSession> {
  return openAppSession(
    context,
    meta.appSlug,
    meta.envSlug,
    meta.orgSlug,
    { email: meta.operatorEmail, password: meta.operatorPassword },
    'Staff Sign In',
  );
}

/**
 * Open an authenticated product-app session for a broker or lender persona.
 *
 * The product app's landing page offers "Sign In"; the session it produces is
 * the broker's own, with the listing's scope set.
 */
export function openBrokerSession(
  context: BrowserContext,
  meta: TestMeta,
  persona: Persona,
): Promise<AuthSession> {
  return openAppSession(context, meta.productAppSlug, meta.envSlug, meta.orgSlug, persona, 'Sign In');
}

/**
 * The app origin a BFF host serves: `bff.{app_host}` serves `https://{app_host}`.
 * The BFF's origin gate allows exactly this value on a cookie-authenticated
 * mutation (a cross-origin page cannot attach the session cookie).
 */
export function appOriginForBff(bffOrigin: string): string {
  const host = new URL(bffOrigin).host.replace(/^bff\./, '');
  return `https://${host}`;
}

/**
 * A proxied service client that sends the same `Origin` a browser would.
 *
 * The BFF refuses a cookie-authenticated state-changing request that carries
 * no `Origin` at all ("origin required"): a browser always sends one on a
 * same-origin fetch, so the header's absence is the anomaly. The engine's
 * `ProxiedApi` issues its requests from Node, where no browser supplies it,
 * so the suite sets the app origin the BFF host serves - the origin the
 * console at that host would send. This is the browser's own credential
 * path, not a bypass: the session cookie and CSRF token still come from the
 * signed-in page.
 */
export function browserProxiedApi(session: AuthSession, service: ProxyService): ProxiedApi {
  const origin = appOriginForBff(session.bff);
  const csrf = session.mutationHeaders['x-bff-csrf'];
  const base = ProxiedApi.forSession(session, service);
  const call = async (
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<{ status: number; body: unknown; ok: boolean }> => {
    const suffix = path.startsWith('/') ? path : `/${path}`;
    const headers: Record<string, string> = {
      accept: 'application/json',
      origin,
      referer: `${origin}/`,
    };
    if (method !== 'GET') {
      if (!csrf) {
        throw new Error(
          `mutate through the proxy: ${method} ${path}: the session carries no CSRF token`,
        );
      }
      headers['x-bff-csrf'] = csrf;
    }
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await session.page.request.fetch(`${base.baseUrl}/proxy/${service}${suffix}`, {
      method,
      headers,
      data: body === undefined ? undefined : JSON.stringify(body),
      failOnStatusCode: false,
    });
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = text.length > 0 ? JSON.parse(text) : null;
    } catch {
      // Not JSON - keep the raw text.
    }
    return { status: res.status(), body: parsed, ok: res.ok() };
  };
  return {
    baseUrl: base.baseUrl,
    get: (path: string) => call('GET', path),
    post: (path: string, body?: unknown) => call('POST', path, body),
    put: (path: string, body?: unknown) => call('PUT', path, body),
    delete: (path: string) => call('DELETE', path),
  } as unknown as ProxiedApi;
}

/** One proxied client for a signed-in session. */
export function operatorApi(session: AuthSession, service: ProxyService): ProxiedApi {
  return browserProxiedApi(session, service);
}

/** The console origin for a recorded tenant - the app instance the operator drives. */
export function consoleOrigin(meta: TestMeta): string {
  return appUrl(meta.appSlug, meta.envSlug, meta.orgSlug);
}

/** The product app origin for a recorded tenant. */
export function productOrigin(meta: TestMeta): string {
  return appUrl(meta.productAppSlug, meta.envSlug, meta.orgSlug);
}

/** The console's BFF origin (`bff.` prefix, never `bff8.`) - the app's own transport. */
export function consoleBffOrigin(meta: TestMeta): string {
  return appBffUrl(meta.appSlug, meta.envSlug, meta.orgSlug);
}

/** The product app's BFF origin (`bff.` prefix, never `bff8.`). */
export function productBffOrigin(meta: TestMeta): string {
  return appBffUrl(meta.productAppSlug, meta.envSlug, meta.orgSlug);
}
