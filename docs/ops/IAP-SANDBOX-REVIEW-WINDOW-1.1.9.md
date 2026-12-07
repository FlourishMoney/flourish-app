# IAP_ACCEPT_SANDBOX: on for the 1.1.9 Apple review window only

Written 2026-12-04. This works the same way as 1.1.7 (`IAP-SANDBOX-REVIEW-WINDOW-1.1.7.md`, kept in the 1.1.7 store worktree, never committed).

Amanda's go, 2026-12-04: "Yes: turn on IAP_ACCEPT_SANDBOX in production for the 1.1.9 review window, the same way as 1.1.7."

## State

- **2026-12-04 16:11:23Z (11:11 ET): `IAP_ACCEPT_SANDBOX` set to `true`.**
  - Netlify site `flourish-money`, **Production context only**.
  - Scopes: builds, functions, post_processing and runtime. It is not a secret.
  - Read back: production `true`. Deploy-preview, branch-deploy and dev have no value.
  - Before that, it had no value in any context.
- **It does nothing until production is deployed again**, because Netlify functions keep the variables of the deploy they were built in.
- **In effect since 2026-12-04 16:12:15Z (11:12 ET).** Production was rebuilt from the same commit (main `0bf195e`) with `netlify api createSiteBuild`.
  - New deploy: **`6b12e63e937efdcfcbf08d03`** (ready, published).
  - Rollback, built without the flag from the same code: **`6b120c628af110a555ff93e7`**.
- **Same code:**
  - Same commit.
  - The same app bundle: `index-jE5a0bLB.js`, with the same bytes.
  - `app.html`, `/`, `/support` and `/privacy` are byte-identical.
  - The `billing` and `revenuecat-webhook` function digests are the same (`36640f77…` and `d1ff72c3…`).
  - The functions were deployed again at 16:12:10Z and 16:12:14Z, after the flag was set.
- **Pages after the deploy:** `/`, `/app.html`, `/support` and `/privacy` on flourishmoney.app all return 200.
- **Proof:** the read-back and the build order.
  - No server code reports the flag, and a live sandbox check needs a signed-in production account that owns a sandbox purchase.
  - The first live proof is Amanda's own TestFlight 1.1.9 test purchase. "Check again" (or Restore purchases) should now unlock her account.
- **Not submitted.** iOS 1.1.9 (526918) is uploaded to App Store Connect. Sending it to App Review is Amanda's button.
- **OFF since 2026-12-07 15:21:31Z** (deploy `6b16cedc3601aecc5857c018`). See "Off" below.

## When it goes off

**The hour Apple approves 1.1.9.** That is when App Store Connect shows the version as Pending Developer Release or Ready for Distribution, whichever comes first.

1. Remove it:
   `netlify env:unset IAP_ACCEPT_SANDBOX --context production --site <site id from .netlify/state.json>`
2. Read it back. Expect "No value set":
   `netlify env:get IAP_ACCEPT_SANDBOX --context production --site <site id>`
3. Deploy production again from main with no code change:
   `netlify api createSiteBuild --data '{"site_id":"<site id>"}'`
   Until that deploy is live, the flag is still on in the running functions.
4. Check that the new deploy is ready and published, and that `/`, `/app.html`, `/support` and `/privacy` return 200.
5. Write the date, the time, the deploy id and its rollback here: see "Off" below.

## Off (2026-12-07)

Apple approved 1.1.9 and it has been on the App Store since 2026-12-05 18:26 UTC. Amanda's go, 2026-12-07: "turn the review-window sandbox flag off now".

- **2026-12-07 15:20:44Z: `IAP_ACCEPT_SANDBOX` unset in Production.**
  - Read back: no value in production, deploy-preview, branch-deploy or dev.
  - No other variable changed: the 38 other production variables have the same fingerprint before and after.
- **In effect since 2026-12-07 15:21:31Z.** Production was rebuilt from main `8bdb93c` with `createSiteBuild`. That is the commit that was live, so there is no code change.
  - New deploy: **`6b16cedc3601aecc5857c018`** (ready, published).
  - Rollback: **`6b14a42c91859633cc9456be`** (the same commit, built with the flag on).
  - Same code: the app bundle is `index-D9QLN3vT.js` on both. The `billing`, `revenuecat-webhook` and `trial-plan-first` digests are the same on both, and the functions were deployed again in the new deploy, after the unset.
- **Pages:** `/`, `/app.html`, `/api/trial-plan-first`, `/support` and `/privacy` return 200. `/get` returns 301 to `/get/`, which returns 200, the same as on the rollback.
- **Proof it is off:**
  - The read-back and the build order, the same proof as when it went on.
  - The live commit's own `acceptSandboxFor` and `storeRowFromSubscriber` were run on a sandbox App Store receipt. With production's environment (no flag), the receipt is refused with reason `"sandbox"`. With `IAP_ACCEPT_SANDBOX=true`, it is accepted.
  - A live refusal needs a signed-in account with a sandbox purchase. The account below gives that proof at its next sync.
- **Accepted as sandbox while it was on (2026-12-04 16:12Z to 2026-12-07 15:21Z), read only:**
  - `ff2e6826-…` (full id in the ops report, not in the repo): first written 2026-12-04 16:34 UTC, `founding_annual` on the App Store. It renewed in the sandbox on 12-05, 12-06 and 12-07 (last 15:16 UTC). It has no production store milestone and no founding seat, and it signed in with Apple (account from 2026-11-19). Most likely Amanda's own TestFlight test.
  - No other account. The only other store row in the window, `ed44a006-…` (2026-12-07 05:12 UTC, monthly trial), is a production purchase: it has a production `store_trial` milestone. There are no RevenueCat deliveries for deleted accounts, and the App Review account has none in the window.
  - Still `active` until its next sync (its sandbox renewal, about 2026-12-08 15:15 UTC, or "Check again"). Then it should be refused and set to `canceled`, as described under "After it goes off".

If Apple rejects 1.1.9 and it is sent again, the flag stays on until that later approval. If the review is abandoned, take it off the same day.

To take it off at once in an emergency, before a rebuild finishes: publish rollback `6b120c628af110a555ff93e7`. It is the same code, built without the flag.

## Why it is on

A reviewer who makes a new account (for example with Continue with Apple) and taps a plan buys in Apple's sandbox.

With the flag off, the server refuses that purchase for every account but the App Review account. The reviewer's new account then stays on "Confirming with the store", and "Check again" gets the same answer every time.

This was seen on 2026-12-04 with Amanda's TestFlight 1.1.9 test purchase. 1.1.8 behaves the same, because the purchase code and the server are unchanged.

## What the flag does (main `0bf195e`)

`netlify/functions/_lib/storeSubscriptions.js`:

```
function acceptSandboxFor(user, env = process.env) {            // line 96
  return env.IAP_ACCEPT_SANDBOX === "true" || isReviewAccountEmail(user && user.email);
}
...
if (sub.is_sandbox && !acceptSandbox) { reason = "sandbox"; continue; }   // line 119
```

- **Off:** a sandbox purchase counts only for the App Review account, which is matched by the SHA-256 of its address.
- **On:** a sandbox purchase counts for **any** account.

Both callers go through `syncStoreSubscription`:
- `billing.js` store_sync (line 236), which is the app's own "Check again".
- `revenuecat-webhook.js` (line 110).

## What still limits a sandbox purchase while it is on

- **Only testers and reviewers can make one.** A sandbox receipt comes only from:
  - a TestFlight build;
  - an Xcode build with our signing;
  - a Play licence tester or internal tester.

  The public App Store and Google Play apps produce production receipts only.
- **It must still be one of our products:** one of our product ids, an App Store or Google Play purchase, and not Family Sharing. It also ends on its own expiry date.
- **Never a founding seat:** `storeSubscriptions.js` line 287 (`&& !sandbox`).
- **Never a creator payment:** `_lib/creators.js` line 260 (`evt.environment !== "PRODUCTION"`).
- **Never a funnel count:** `_lib/funnel.js` line 90.

So while it is on, a tester or reviewer can unlock the paid features on their own account for as long as their sandbox subscription runs. No real customer can, and no money, founding seat or creator payment moves.

## After it goes off

A sandbox subscription already written to `subscriptions` is not removed at once.

On that account's next sync (the app's "Check again", or a RevenueCat webhook):
- the purchase is refused again (`reason = "sandbox"`);
- the row is set to `canceled`.

The App Review account is the exception, as before.

## Later (not built): no one should be stuck on "Confirming with the store"

These are Amanda's words of 2026-12-04: "not now". The flag only covers the review window.

A sandbox purchase on an ordinary account still leaves the screen stuck once the flag is off. Today the only ways out of the plans screen are Sign out and Delete Account. The fix, with line numbers at main `0bf195e`:

1. **`netlify/functions/billing.js` ~279:** the store_status and store_sync reply. Add why the purchase did not count (for example `refused: "sandbox"`) from `syncStoreSubscription`'s `reason`. Today the reply carries no reason.
2. **`src/lib/storeBilling.js` 99-110 (`confirmWithServer`):** stop retrying when the reply says sandbox, and return a distinct outcome such as `"test_purchase"`. Today it tries 5 times, 1.5 s apart, and ends at `"unconfirmed"`.
3. **`src/lib/storeOffer.js` ~141:** add words for that outcome next to `unconfirmed`. Amanda must approve the wording.
4. **`src/App.jsx` 18373 (`askStore`):** put a time limit on the `fetch` with an AbortController, so a slow network cannot hang the screen.
5. **`src/App.jsx` 14797-14814 (`finish`, `waiting`, `doCheck`) and the Check again button below it:**
   - check again a few times in the background, with a limit on the number of tries;
   - then show a clear message with a contact-support line;
   - leave the plan buttons and Restore purchases usable, instead of disabled while `waiting`.
