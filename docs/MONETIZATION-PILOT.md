# VÉRIX — Cookieless advertising pilot

## Decision

Prepare a single, non-sticky, clearly-labelled display slot in the main menu only. Do not show ads in the ASF/IMT consultation workspace, history, results, modules, or Windows portable build.

## Candidate network

Adimite is the first pilot candidate because its own publisher terms state:
- 70% share of valid billed impressions and clicks;
- no stated minimum traffic;
- publisher withdrawal minimum of USD 10 through Stripe Connect;
- its tag sets no cookies and writes no local storage;
- the publisher can block advertisers/categories and pause a site.

Important limitation: Adimite's terms also state that campaigns are not reviewed before serving. Therefore the VÉRIX slot remains disabled until the publisher account, Stripe payout capability, category controls, and a safe initial set of ads have been checked. The network must be disabled immediately if an unsuitable creative or destination is observed.

## Implementation in this branch

- One hidden slot in the home-menu footer.
- No ad script loads unless a valid zone ID is supplied in `data-ad-zone`.
- One asynchronous request maximum per page load.
- Script is allowed only on the official HTTPS GitHub Pages host.
- Never loads in the local Windows portable host.
- Waits until the home menu/slot is visible and the initial ASF notice is closed.
- No cookies, localStorage, analytics, pixels, pop-ups, interstitials, auto-refresh, or ad placement over query results.
- The slot is not loaded on operational query/module screens.

## Activation checklist

1. Create/verify the publisher account using the owner's email and business/tax details.
2. Confirm Stripe Connect payouts are enabled for a Portuguese publisher and the USD 10 withdrawal threshold is live for this account.
3. Register the official VÉRIX web property and obtain its unique zone ID.
4. Review the available category/advertiser block controls and the first creatives.
5. Put the zone ID in `data-ad-zone` and keep the change in this pilot branch.
6. Build and verify the site, inspect browser storage/network requests, and test desktop/mobile.
7. Only merge/deploy after the owner has reviewed the live creative and the ad behaves as a single quiet banner.

## Measurement

Use the ad network's own aggregate publisher report for impressions, valid clicks, and earnings. Do not add a visitor identifier or persist user-level ad analytics in VÉRIX. Compare the effective RPM and fill rate after a real test period; don't extrapolate publisher revenue from visits alone.
