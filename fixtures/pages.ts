// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Lend8:E2E
// SPDX-License-Identifier: Apache-2.0

// fixtures/pages.ts - every operator page the Lend8 services publish.
//
// The console is a rendering host: each service defines its admin pages in
// `src/admin_ui.rs` and publishes them at `GET /v1/admin/ui/{page}`; the console
// paints `#/{service}/{page}`. This manifest mirrors the services' page
// dispatch so a page added to a service that never reaches this list is an
// obvious omission at review time, and so a failure names the exact page.
//
// It is deliberately data, not prose. The page-walk spec visits every entry and
// asserts the page reaches a real definition - coverage of the SURFACE; the
// scenario specs cover depth.

import type { ConsoleRoute } from './console.js';

/** The Lend8 services the console renders, in sidebar order. */
export const SERVICES = [
  'lend8-mortgages',
  'lend8-criteria',
  'lend8-offers',
  'lend8-amendments',
  'lend8-messaging',
  'lend8-sharing',
  'lend8-accounts',
] as const;

/** One service's pages, in the order the service dispatches them. */
export interface ServicePages {
  /** The service leaf (also the hash-route segment and the BFF proxy leaf). */
  service: (typeof SERVICES)[number];
  /** The label the console sidebar renders for this service section. */
  label: string;
  /** Every page the service publishes. */
  pages: ConsoleRoute[];
}

/** Every published page, per service. */
export const PAGE_MANIFEST: ServicePages[] = [
  {
    service: 'lend8-mortgages',
    label: 'Mortgages',
    pages: [
      { route: '/lend8-mortgages/overview', title: 'Mortgages Overview', card: 'Mortgage deals' },
      { route: '/lend8-mortgages/mortgages', title: 'Mortgages', card: 'Deal records' },
      { route: '/lend8-mortgages/mortgages/new', title: 'New Mortgage', card: 'Deal entry' },
      { route: '/lend8-mortgages/settings', title: 'Mortgages Settings', card: 'Mortgage posture' },
    ],
  },
  {
    service: 'lend8-criteria',
    label: 'Criteria',
    pages: [
      { route: '/lend8-criteria/overview', title: 'Criteria Overview', card: 'Lender criteria' },
      { route: '/lend8-criteria/criteria', title: 'Criteria', card: 'Lending boxes' },
      { route: '/lend8-criteria/criteria/new', title: 'New Criterion', card: 'Criterion entry' },
      { route: '/lend8-criteria/settings', title: 'Criteria Settings', card: 'Criteria posture' },
    ],
  },
  {
    service: 'lend8-offers',
    label: 'Offers',
    pages: [
      { route: '/lend8-offers/overview', title: 'Offers Overview', card: 'Lender offers' },
      { route: '/lend8-offers/offers', title: 'Offers', card: 'Offer records' },
      { route: '/lend8-offers/offers/new', title: 'New Offer', card: 'Offer entry' },
      { route: '/lend8-offers/settings', title: 'Offers Settings', card: 'Offer posture' },
    ],
  },
  {
    service: 'lend8-amendments',
    label: 'Amendments',
    pages: [
      { route: '/lend8-amendments/overview', title: 'Amendments Overview', card: 'Deal amendments' },
      { route: '/lend8-amendments/amendments', title: 'Amendments', card: 'Amendment records' },
      {
        route: '/lend8-amendments/amendments/new',
        title: 'New Amendment',
        card: 'Amendment entry',
      },
      { route: '/lend8-amendments/settings', title: 'Amendments Settings', card: 'Amendment posture' },
    ],
  },
  {
    service: 'lend8-messaging',
    label: 'Messaging',
    pages: [
      { route: '/lend8-messaging/overview', title: 'Messaging Overview', card: 'Deal chat' },
      { route: '/lend8-messaging/messages', title: 'Messages', card: 'Message records' },
      { route: '/lend8-messaging/messages/new', title: 'New Message', card: 'Message entry' },
      { route: '/lend8-messaging/settings', title: 'Messaging Settings', card: 'Messaging posture' },
    ],
  },
  {
    service: 'lend8-sharing',
    label: 'Sharing',
    pages: [
      { route: '/lend8-sharing/overview', title: 'Sharing Overview', card: 'Share links' },
      { route: '/lend8-sharing/shares', title: 'Shares', card: 'Recorded shares' },
      { route: '/lend8-sharing/shares/new', title: 'New Share', card: 'Share entry' },
      { route: '/lend8-sharing/settings', title: 'Sharing Settings', card: 'Sharing posture' },
    ],
  },
  {
    service: 'lend8-accounts',
    label: 'Accounts',
    pages: [
      { route: '/lend8-accounts/overview', title: 'Accounts Overview', card: 'Person records and licences' },
      { route: '/lend8-accounts/persons', title: 'Persons', card: 'Registered persons' },
      { route: '/lend8-accounts/persons/new', title: 'New Person', card: 'Person entry' },
      { route: '/lend8-accounts/licences', title: 'Licences', card: 'Licence registry' },
      { route: '/lend8-accounts/licences/new', title: 'New Licence', card: 'Licence entry' },
      { route: '/lend8-accounts/settings', title: 'Accounts Settings', card: 'Account posture' },
    ],
  },
];

/** Every page across all services, flattened. */
export function allPages(): ConsoleRoute[] {
  return PAGE_MANIFEST.flatMap((s) => s.pages);
}

/** One page on one service, looked up by route, or a loud error. */
export function pageByRoute(route: string): ConsoleRoute {
  const hit = allPages().find((p) => p.route === route);
  if (!hit) {
    throw new Error(`no manifest page for route "${route}"`);
  }
  return hit;
}

/** One service's page list, or a loud error. */
export function pagesOf(service: (typeof SERVICES)[number]): ConsoleRoute[] {
  const hit = PAGE_MANIFEST.find((s) => s.service === service);
  if (!hit) {
    throw new Error(`no manifest pages for service "${service}"`);
  }
  return hit.pages;
}
