// tests/enrichBatches.test.cjs
// -----------------------------------------------------------------------------
// CAPACITOR-Z (Sentry, first seen 2026-12-03 07:41 UTC): "Error: Request too large". enrichTxns sent every
// eligible transaction in ONE /api/plaid request, each with every field it carries. Past ~620 transactions the
// body passed plaid.js's 200,000-character guard and the server answered 413, so a large household got no clean
// names or logos. And the 30-minute refresh passed no stored transactions, so each full re-read sent them all again.
//   1  700 transactions go out as 7 requests of at most 100, each under 200,000 characters, the server's guard
//   2  each transaction sent carries only id, name, amount and currency
//   3  a failed batch keeps every transaction (none lost, same order), keeps the other batches' results, reports once
//   4  what Enrich already answered for is not sent again, and what it gave is carried onto the fresh copy
//   5  the guard and the refresh call site, read from the source
// Synthetic data only.
// -----------------------------------------------------------------------------
"use strict";
const { create } = require("./_runner.cjs");
const fs = require("fs");
const path = require("path");

const REPO = path.join(__dirname, "..");
const read = (...p) => fs.readFileSync(path.join(REPO, ...p), "utf8");

// The client's body: what callPlaid in App.jsx sends, minus the small store-billing fields it adds.
const bodyOf = (action, params) => JSON.stringify({ action, ...params });

(async () => {
  const t = create();
  const { enrichTxns } = await import("../src/lib/financialCalculations.js");
  const { normaliseTxns } = await import("../src/lib/plaidNormalize.js");

  const accounts = [
    { id: "acc_chq", institution: "Synthetic Bank" },
    { id: "acc_visa", institution: "Synthetic Bank" },
    { id: "acc_manual", institution: "Manual" },
  ];
  // 700 posted transactions on Plaid accounts, with long bank-style names and logos, through the real normaliser.
  const raw = [];
  for (let i = 0; i < 700; i++) {
    const day = String(1 + (i % 28)).padStart(2, "0");
    raw.push({
      id: `txn_${String(i).padStart(4, "0")}_synthetic_plaid_transaction_identifier`,
      date: `2026-11-${day}`,
      name: `POS PURCHASE ${i} SYNTHETIC MERCHANT NAME LONG ENOUGH TO LOOK LIKE A REAL BANK DESCRIPTOR #${100000 + i}`,
      amount: (i % 9 === 0 ? -1 : 1) * (12.34 + i),
      category: "FOOD_AND_DRINK",
      pending: false,
      account_id: i % 2 ? "acc_visa" : "acc_chq",
      currency: "CAD",
      logo_url: `https://logos.example.invalid/${i}.png`,
    });
  }
  const txns = normaliseTxns(raw, new Date("2026-11-30T12:00:00"));
  // Plus two that are never sent: one pending, one on a manual account.
  txns.push({ ...txns[0], id: "txn_pending", pending: true });
  txns.push({ ...txns[1], id: "txn_manual", account_id: "acc_manual" });

  // The old single request, for the record: this is what the server refused.
  t.ok(bodyOf("enrich_transactions", { transactions: txns.slice(0, 700) }).length > 200000,
    `0 the old single request for 700 was over 200,000 characters (${bodyOf("enrich_transactions", { transactions: txns.slice(0, 700) }).length})`);

  // A fake callPlaid: records each request, enforces the server's guard, answers like plaid.js does.
  const makeFake = (failOn = new Set()) => {
    const calls = [];
    const fn = async (action, params, opts) => {
      const body = bodyOf(action, params);
      calls.push({ action, params, opts, size: body.length });
      if (body.length > 200000) throw new Error("Request too large");
      if (failOn.has(calls.length)) throw new Error("Plaid error");
      return { enriched: params.transactions.map(x => ({ id: x.id, name: `Clean ${x.id.slice(4, 8)}`, logo: `https://logo.invalid/${x.id.slice(4, 8)}`, category_primary: "FOOD_AND_DRINK", category_detailed: "FOOD_AND_DRINK_GROCERIES", location_city: "Toronto", location_region: "ON" })) };
    };
    return { fn, calls };
  };

  // ── 1 + 2: batches, size, fields ──
  {
    const { fn, calls } = makeFake();
    const errs = [];
    const out = await enrichTxns(txns, [], accounts, fn, "jwt_synthetic", e => errs.push(e));
    t.eq(calls.length, 7, "1a 700 eligible transactions go out as 7 requests");
    t.ok(calls.every(c => c.action === "enrich_transactions" && c.params.transactions.length <= 100), `1b each request holds at most 100 (${calls.map(c => c.params.transactions.length).join(", ")})`);
    t.eq(calls.reduce((n, c) => n + c.params.transactions.length, 0), 700, "1c together they hold all 700, each once");
    t.eq(new Set(calls.flatMap(c => c.params.transactions.map(x => x.id))).size, 700, "1d no transaction is sent twice");
    t.ok(calls.every(c => c.size < 200000), `1e every request is under 200,000 characters (largest ${Math.max(...calls.map(c => c.size))})`);
    t.ok(calls.every(c => c.opts && c.opts.jwt === "jwt_synthetic"), "1f each request carries the sign-in token");
    t.ok(!calls.some(c => c.params.transactions.some(x => x.id === "txn_pending" || x.id === "txn_manual")), "1g pending and manual transactions are not sent");
    t.ok(calls.every(c => c.params.transactions.every(x => JSON.stringify(Object.keys(x).sort()) === JSON.stringify(["amount", "currency", "id", "name"]))),
      "2a each transaction sent has exactly id, name, amount and currency");
    const first = calls[0]?.params.transactions[0] || {};
    const src = txns.find(x => x.id === first.id) || {};
    t.eq([first.id, first.name, first.amount, first.currency], [src.id, src.name, src.amount, src.currency], "2b with the transaction's own values");
    t.eq(errs.length, 0, "1h no error reported");
    t.eq(out.length, txns.length, "1i every transaction comes back");
    t.eq(out.filter(x => x.enriched).length, 700, "1j all 700 are enriched");
    t.ok(out.find(x => x.id === "txn_pending").enriched !== true && out.find(x => x.id === "txn_manual").enriched !== true, "1k pending and manual stay as they were");
  }

  // ── 3: a failed batch ──
  {
    const { fn, calls } = makeFake(new Set([3, 5])); // the 3rd and 5th requests fail
    const errs = [];
    const before = JSON.stringify(txns);
    const out = await enrichTxns(txns, [], accounts, fn, "jwt_synthetic", e => errs.push(e));
    t.eq(calls.length, 7, "3a a failed batch does not stop the others");
    t.eq(out.length, txns.length, "3b no transaction is lost");
    t.eq(out.map(x => x.id), txns.map(x => x.id), "3c same transactions, same order");
    const failedIds = new Set([...(calls[2]?.params.transactions || []), ...(calls[4]?.params.transactions || [])].map(x => x.id));
    t.eq(failedIds.size, 200, "3d the two failed batches held 200");
    const failedOut = out.filter(x => failedIds.has(x.id));
    t.ok(failedOut.every(x => !x.enriched && !x.enrichTried), "3e those 200 are not marked enriched or tried, so a later run can try them again");
    t.ok(failedOut.every(x => JSON.stringify(x) === JSON.stringify(txns.find(o => o.id === x.id))), "3f and they come back exactly as they went in");
    t.eq(out.filter(x => x.enriched).length, 500, "3g the other 500 keep their results");
    t.eq(errs.length, 1, "3h the failure is reported once, not once per batch");
    t.eq(JSON.stringify(txns), before, "3i the input list is not changed");
  }
  {
    // Every request fails (offline): the list comes back as it went in, one report.
    const errs = [];
    const out = await enrichTxns(txns, [], accounts, async () => { throw new Error("offline"); }, "jwt_synthetic", e => errs.push(e));
    t.eq(JSON.stringify(out), JSON.stringify(txns), "3j every batch failing returns the list unchanged");
    t.eq(errs.length, 1, "3k and reports once");
  }
  {
    // Enrich answers but gives nothing back for some: they are marked tried, not enriched.
    const calls = [];
    const fn = async (action, params) => { calls.push(params.transactions.length); return { enriched: params.transactions.filter((_, i) => i % 2 === 0).map(x => ({ id: x.id, name: "Clean" })) }; };
    const out = await enrichTxns(txns.slice(0, 10), [], accounts, fn, "jwt");
    t.eq([out.filter(x => x.enriched).length, out.filter(x => x.enrichTried).length], [5, 5], "3l answered with nothing: marked tried, not enriched");
  }

  // ── 4: not sent again ──
  {
    const first = await enrichTxns(txns, [], accounts, makeFake().fn, "jwt");
    // A full re-read: the bank sends the same 700 back as fresh raw copies (plus one new one).
    const fresh = normaliseTxns(raw, new Date("2026-11-30T12:00:00"));
    fresh[0] = { ...fresh[0], amount: 99.99 }; // modified by the bank
    fresh.push({ ...fresh[1], id: "txn_new_one", name: "NEW SYNTHETIC MERCHANT" });
    const { fn, calls } = makeFake();
    const out = await enrichTxns(fresh, first, accounts, fn, "jwt");
    t.eq(calls.length, 1, "4a a re-read sends only the new transaction");
    t.eq((calls[0]?.params.transactions || []).map(x => x.id), ["txn_new_one"], "4b which is the new one");
    t.eq(out.length, fresh.length, "4c every transaction comes back");
    t.ok(out.every(x => x.enriched), "4d all keep their clean names and logos");
    const o0 = out.find(x => x.id === fresh[0].id), f0 = first.find(x => x.id === fresh[0].id);
    t.eq([o0.name, o0.logo, o0.enrichCategory, o0.enrichCategoryDetailed, o0.enrichLocation], [f0.name, f0.logo, f0.enrichCategory, f0.enrichCategoryDetailed, f0.enrichLocation], "4e what Enrich gave is carried onto the fresh copy");
    t.eq(o0.amount, 99.99, "4f the bank's fresh amount is kept");
    // Nothing new at all: no request.
    const none = makeFake();
    const out2 = await enrichTxns(normaliseTxns(raw, new Date("2026-11-30T12:00:00")), first, accounts, none.fn, "jwt");
    t.eq(none.calls.length, 0, "4g a re-read with nothing new sends nothing");
    t.ok(out2.length === 700 && out2.every(x => x.enriched && x.name.startsWith("Clean ")), "4h and all 700 keep what Enrich gave");
    // Tried with nothing back: not sent again either, and still marked tried.
    const tried = txns.slice(0, 3).map(x => ({ ...x, enrichTried: true }));
    const t3 = makeFake();
    const out3 = await enrichTxns(txns.slice(0, 3), tried, accounts, t3.fn, "jwt");
    t.ok(t3.calls.length === 0 && out3.every(x => x.enrichTried && !x.enriched), "4i tried before: not sent again, still marked tried");
    // Failed before (no mark): sent again.
    const t4 = makeFake();
    await enrichTxns(txns.slice(0, 3), txns.slice(0, 3), accounts, t4.fn, "jwt");
    t.eq(t4.calls.length, 1, "4j failed before (stored without a mark): tried again");
  }

  // ── 5: the server guard and the refresh call site ──
  {
    const PLAID = read("netlify", "functions", "plaid.js");
    t.ok(/const MAX_BODY_BYTES = 200000;/.test(PLAID) && /> MAX_BODY_BYTES\) \{\s*return \{ statusCode: 413[\s\S]{0,120}Request too large/.test(PLAID),
      "5a plaid.js still refuses bodies over 200,000 characters with 413 Request too large (the limit these tests hold to)");
    const APP = read("src", "App.jsx");
    t.ok(/backgroundRefresh\(isPremium, setAppData, [^\n]*existingTxns: appData\?\.transactions \|\| \[\]/.test(APP), "5b the refresh passes the stored transactions");
    t.ok(/enrichTxns\(normalisedTxns, Array\.isArray\(opts\.existingTxns\) \? opts\.existingTxns : \[\], rawFreshAccounts/.test(APP), "5c and backgroundRefresh hands them to enrichTxns");
  }

  t.summary("enrichBatches.test");
  setImmediate(() => process.exit(process.exitCode || 0));
})();
