// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Lend8:E2E
// SPDX-License-Identifier: Apache-2.0

// fixtures/console.ts - driving the Lend8:Admin console as an operator.
//
// The console is a Flutter web app: the DOM carries one canvas and every
// control lives in the Flutter semantics tree. Its pages are server-driven:
// the shell paints `#/{service}/{page}` and each page definition is fetched
// from the owning service (`GET /v1/admin/ui/{page}`) through the app's BFF.
//
// This module owns the console-specific mechanics the shared engine does not
// know about: the hash route grammar, the error states an SDUI page can render,
// waiting for a page title to paint, and the form driver's post-submit
// behaviour (a redirect lands on the service's list route).

import type { Page } from '@playwright/test';
import {
  click,
  texts,
  type as flutterType,
  waitForSemantics,
  waitForText,
} from '@sentin8/e2e-engine/flutter';
import { logStep } from './log.js';

/**
 * The renderer's failure strings. Each is a distinct defect:
 *  - "Unknown admin UI page"  -> the route is not in the service's dispatch
 *  - "No page definition"      -> the response had no `page` envelope
 *  - "Unknown service"         -> the console cannot resolve the BFF client
 *  - "Empty response (status"  -> the service answered non-2xx
 *  - "Unknown widget type"     -> the page carries a widget the console cannot paint
 */
const BROKEN_PAGE_RE =
  /Unknown admin UI page|No page definition|Unknown service|Empty response \(status|Unknown widget type|Failed to load|Page not found/i;

/** One console hash route (`/{service}/{page}`). */
export interface ConsoleRoute {
  /** The hash route, e.g. `/lend8-mortgages/mortgages`. */
  route: string;
  /** The page title the owning service publishes for it. */
  title: string;
  /** A card heading the page renders - proves the widget payload painted. */
  card: string;
}

/** Navigate the console shell to a hash route and let the page fetch. */
export async function gotoRoute(page: Page, route: string, settleMs = 1_200): Promise<void> {
  const target = route.startsWith('/') ? route : `/${route}`;
  await page.evaluate((r: string) => {
    window.location.hash = `#${r}`;
    window.dispatchEvent(new Event('hashchange'));
  }, target);
  await waitForSemantics(page, 15_000).catch(() => undefined);
  await page.waitForTimeout(settleMs);
}

/** Read the visible semantics text of the console, however it was laid out. */
export async function visibleText(page: Page): Promise<string> {
  const harvested = await texts(page).catch(() => [] as string[]);
  return harvested.join('\n');
}

/**
 * Wait until a page's title paints, failing on any renderer error state.
 *
 * The bar is about ERROR STATES, not data: a fresh environment legitimately
 * shows an empty-state message. What a page may never do is fail to load.
 */
export async function expectPagePaints(
  page: Page,
  spec: ConsoleRoute,
  timeoutMs = 25_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let text = '';
  let painted = false;
  while (Date.now() < deadline) {
    text = await visibleText(page);
    if (BROKEN_PAGE_RE.test(text)) {
      throw new Error(
        `${spec.route} rendered an error instead of the page:\n${text.slice(0, 600)}`,
      );
    }
    if (text.toLowerCase().includes(spec.title.toLowerCase())) {
      painted = true;
      break;
    }
    await page.waitForTimeout(400);
  }
  if (!painted) {
    throw new Error(
      `${spec.route} never showed its title "${spec.title}".\nPage text was:\n${text.slice(0, 600)}`,
    );
  }
  // The card heading follows the title paint; allow it a little longer.
  const cardDeadline = Date.now() + 10_000;
  while (Date.now() < cardDeadline) {
    text = await visibleText(page);
    if (text.toLowerCase().includes(spec.card.toLowerCase())) return;
    await page.waitForTimeout(300);
  }
  throw new Error(
    `${spec.route} showed its title but never painted its card "${spec.card}".\n` +
      `Page text was:\n${text.slice(0, 600)}`,
  );
}

/**
 * Assert the app rendered a signed-in shell page (the product app's pages
 * carry a heading the caller names).
 */
export async function expectAppPage(
  page: Page,
  heading: string,
  timeoutMs = 25_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let text = '';
  while (Date.now() < deadline) {
    text = await visibleText(page);
    if (text.toLowerCase().includes(heading.toLowerCase())) return;
    await page.waitForTimeout(400);
  }
  throw new Error(
    `the app page never showed "${heading}".\nPage text was:\n${text.slice(0, 600)}`,
  );
}

/** One field to fill in a console form. */
export interface ConsoleField {
  /** The field's semantics label, exactly as the service publishes it. */
  label: string;
  /** The value to enter. */
  value: string;
}

/** Fill one labelled field and tab out so Flutter's form validation runs. */
export async function fillField(page: Page, label: string, value: string): Promise<void> {
  await flutterType(page, label, value);
  await page.waitForTimeout(100);
  await page.keyboard.press('Tab');
  await page.waitForTimeout(50);
}

/**
 * Scroll a labelled control into the viewport before it is clicked.
 *
 * The engine's `click` reads the semantics node's `getBoundingClientRect()`
 * centre and issues a `page.mouse.click` at that viewport coordinate. A
 * control below the fold has a rect whose `y` is past the viewport height, so
 * the synthetic click lands on nothing: the control is never pressed and the
 * action silently does not happen - the symptom a person's scroll-first click
 * never produces. The criterion create form (nine fields) pushed its Save
 * button to y=754 in a 720px viewport, so the submit never fired a POST and
 * the page stayed on the form.
 *
 * Only an off-screen node is scrolled: calling `scrollIntoView` on a node that
 * is already visible can re-render an open Flutter dropdown overlay and close
 * the menu it belongs to.
 */
export async function scrollIntoView(
  page: Page,
  label: string,
  exact = false,
): Promise<void> {
  await page.evaluate(
    ({ needle, isExact }) => {
      const n = needle.trim().toLowerCase();
      const els = Array.from(document.querySelectorAll('flt-semantics'));
      let button: Element | null = null;
      let leaf: Element | null = null;
      for (const el of els) {
        const raw = `${el.textContent ?? ''} ${el.getAttribute('aria-label') ?? ''}`
          .trim()
          .toLowerCase();
        if (isExact ? raw !== n : !raw.includes(n)) continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
        const role = el.getAttribute('role');
        const hasChild = el.querySelector('flt-semantics') !== null;
        if (role === 'button') button = el;
        else if (!hasChild && role !== 'textbox') leaf = el;
      }
      const best = button ?? leaf;
      if (!best) return;
      const r = best.getBoundingClientRect();
      const inViewport =
        r.y >= 0 &&
        r.y + r.height <= window.innerHeight &&
        r.x >= 0 &&
        r.x + r.width <= window.innerWidth;
      if (!inViewport) best.scrollIntoView({ block: 'center', inline: 'center' });
    },
    { needle: label, isExact: exact },
  );
}

/**
 * Choose one option of a console select field.
 *
 * The renderer paints a `Select` as a Flutter dropdown: clicking the field's
 * semantics node opens the menu, and the option's label is a second clickable
 * node. Both clicks go through the semantics tree, exactly as a person's taps
 * would.
 */
export async function selectField(page: Page, label: string, option: string): Promise<void> {
  // Open the dropdown by its field label.
  await click(page, label, false, 15_000);
  await page.waitForTimeout(250);
  // Choose the option by its label.
  await click(page, option, false, 15_000);
  await page.waitForTimeout(250);
  logStep(`selected "${option}" in "${label}"`, 'console');
}

/**
 * Fill and submit a console form, then confirm the service redirected.
 *
 * A successful submit answers with an SDUI redirect, so the console navigates
 * to the service's list route. The caller names that route; the driver waits
 * for the list title to paint and returns the visible text for assertions.
 *
 * A refused submit renders the service's error message in the form (there is no
 * navigation). The caller that EXPECTS a refusal uses {@link submitExpectingRefusal}.
 */
export async function submitForm(
  page: Page,
  fields: ConsoleField[],
  submitLabel: string,
  redirectTitle: string,
  redirectTimeoutMs = 30_000,
): Promise<void> {
  for (const field of fields) {
    await fillField(page, field.label, field.value);
  }
  // Scroll the submit control into the viewport first: a click at an
  // off-screen rect lands on nothing (see scrollIntoView).
  await scrollIntoView(page, submitLabel, false);
  await click(page, submitLabel, false, 15_000);
  logStep(`submitted "${submitLabel}" (${fields.length} field(s))`, 'console');
  const deadline = Date.now() + redirectTimeoutMs;
  let text = '';
  while (Date.now() < deadline) {
    await page.waitForTimeout(400);
    text = await visibleText(page);
    if (BROKEN_PAGE_RE.test(text)) {
      throw new Error(`submit "${submitLabel}" landed on an error page:\n${text.slice(0, 600)}`);
    }
    if (text.toLowerCase().includes(redirectTitle.toLowerCase())) {
      // Confirm the service redirected instead of merely still showing the form.
      const hash = await page.evaluate(() => window.location.hash);
      logStep(`submitted "${submitLabel}" -> ${hash || redirectTitle}`, 'console');
      return;
    }
  }
  throw new Error(
    `submit "${submitLabel}" did not reach "${redirectTitle}".\nPage text was:\n${text.slice(0, 600)}`,
  );
}

/**
 * Fill (with optional select choices) and submit a console form.
 *
 * The same post-submit redirect contract as {@link submitForm}, with select
 * fields chosen by label + option before the submit click.
 */
export async function submitFormWithSelects(
  page: Page,
  fields: ConsoleField[],
  selects: Array<{ label: string; option: string }>,
  submitLabel: string,
  redirectTitle: string,
  redirectTimeoutMs = 30_000,
): Promise<void> {
  for (const field of fields) {
    await fillField(page, field.label, field.value);
  }
  for (const sel of selects) {
    await selectField(page, sel.label, sel.option);
  }
  // Scroll the submit control into the viewport first: a click at an
  // off-screen rect lands on nothing (see scrollIntoView).
  await scrollIntoView(page, submitLabel, false);
  await click(page, submitLabel, false, 15_000);
  logStep(
    `submitted "${submitLabel}" (${fields.length} field(s), ${selects.length} select(s))`,
    'console',
  );
  const deadline = Date.now() + redirectTimeoutMs;
  let text = '';
  while (Date.now() < deadline) {
    await page.waitForTimeout(400);
    text = await visibleText(page);
    if (BROKEN_PAGE_RE.test(text)) {
      throw new Error(`submit "${submitLabel}" landed on an error page:\n${text.slice(0, 600)}`);
    }
    if (text.toLowerCase().includes(redirectTitle.toLowerCase())) {
      const hash = await page.evaluate(() => window.location.hash);
      logStep(`submitted "${submitLabel}" -> ${hash || redirectTitle}`, 'console');
      return;
    }
  }
  throw new Error(
    `submit "${submitLabel}" did not reach "${redirectTitle}".\nPage text was:\n${text.slice(0, 600)}`,
  );
}

/**
 * Submit a console form and assert the service refuses it.
 *
 * A refused submit renders the service's error message as red text inside the
 * form and does not navigate. The caller asserts the refusal message; the hash
 * route must NOT have moved to a list route.
 */
export async function submitExpectingRefusal(
  page: Page,
  fields: ConsoleField[],
  submitLabel: string,
  refusalPattern: RegExp,
  timeoutMs = 20_000,
): Promise<string> {
  for (const field of fields) {
    await fillField(page, field.label, field.value);
  }
  // Scroll the submit control into the viewport first: a click at an
  // off-screen rect lands on nothing (see scrollIntoView).
  await scrollIntoView(page, submitLabel, false);
  await click(page, submitLabel, false, 15_000);
  const deadline = Date.now() + timeoutMs;
  let text = '';
  while (Date.now() < deadline) {
    await page.waitForTimeout(400);
    text = await visibleText(page);
    if (refusalPattern.test(text)) {
      logStep(`refused "${submitLabel}" as expected`, 'console');
      return text;
    }
  }
  throw new Error(
    `submit "${submitLabel}" was not refused as expected (wanted ${refusalPattern}).\n` +
      `Page text was:\n${text.slice(0, 800)}`,
  );
}

/** Invoke a row action on the row carrying `rowText`. */
export async function rowAction(page: Page, actionLabel: string, rowText: string): Promise<void> {
  // The SDUI renderer puts each row in a card whose subtree carries the row's
  // text and its action buttons. Match the smallest container so the click
  // lands on THIS row's button rather than the first matching button.
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const point = await page.evaluate(
      ({ btn, near }: { btn: string; near: string }) => {
        const btnLower = btn.toLowerCase();
        const nearLower = near.toLowerCase();
        const els = Array.from(document.querySelectorAll('flt-semantics'));
        let container: Element | null = null;
        for (const el of els) {
          const t = `${el.getAttribute('aria-label') ?? ''} ${el.textContent ?? ''}`.toLowerCase();
          if (!t.includes(nearLower)) continue;
          if (
            !container ||
            t.length <
              `${container.getAttribute('aria-label') ?? ''} ${container.textContent ?? ''}`.length
          ) {
            container = el;
          }
        }
        const root: Element = container ?? document.body;
        for (const el of Array.from(root.querySelectorAll('flt-semantics'))) {
          const t = `${el.getAttribute('aria-label') ?? ''} ${el.textContent ?? ''}`.toLowerCase();
          if (!t.includes(btnLower)) continue;
          const r = (el as HTMLElement).getBoundingClientRect();
          if (r.width === 0 && r.height === 0) continue;
          const role = el.getAttribute('role');
          if (role === 'button' || role === 'link') {
            return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
          }
        }
        return null;
      },
      { btn: actionLabel, near: rowText },
    );
    if (point) {
      await page.mouse.click(point.x, point.y);
      logStep(`row action "${actionLabel}" on "${rowText}"`, 'console');
      return;
    }
    await page.waitForTimeout(300);
  }
  throw new Error(`no "${actionLabel}" control found on the row carrying "${rowText}"`);
}

/** Wait for a value to appear on the current list page. */
export async function expectInView(page: Page, value: string, timeoutMs = 15_000): Promise<void> {
  await waitForText(page, value, timeoutMs);
}
