// tests/enrichBatches.test.cjs
// -----------------------------------------------------------------------------
// CAPACITOR-Z (Sentry, first seen 2026-12-03 07:41 UTC): "Error: Request too large". enrichTxns sent every
// eligible transaction in ONE /api/plaid request, each with every field it carries. Past ~620 transactions the
// body passed plaid.js's 200,000-character guard and the server answered 413, so a large household got no clean
// names or logos. And the 30-minute refresh passed no stored transactions, so each full re-read sent them all again.
//   1  requests by count AND size: at most 100 rows, a body under 150,000 (UTF-8 bytes of the REAL body callPlaid
//      sends, store_billing included), names cut to 300 characters, a row too big alone skipped and left unmarked
//   2  each row sent carries exactly id, name, amount and currency, with its own values
//   3  failures: an error, a missing array, an empty array or a row left out of the answer leave rows as they came,
//      unmarked; a real "no match" row is an answer; errors are reported once
//   4  duplicate ids go to different requests, and each answer lands only on the row of its own request
//   5  reuse: a stored answer is reused only while the bank sends the same name and amount under that id
//   6  the real backgroundRefresh and its merge, end to end, with a fake server
//   7  the server guard and the reconnect call site, read from the source
//   8  round 3: eligible before reuse; the cache also matches account and currency; Enrich's logo kept apart from
//      the bank's; a reconnect reuses only its own bank's rows (the real enrichLinkedTxns); too-big reported once
// Synthetic data only.
// -----------------------------------------------------------------------------
"use strict";
const { create } = require("./_runner.cjs");
const fs = require("fs");
const path = require("path");
const { loadApp, describe, REPO } = require("./_renderApp.cjs");

const read = (...p) => fs.readFileSync(path.join(REPO, ...p), "utf8");
const utf8 = (s) => Buffer.byteLength(s, "utf8");
const FOUR = JSON.stringify(["amount", "currency", "id", "name"]);

(async () => {
  const t = create();
  const F = await import("../src/lib/financialCalculations.js");
  const { enrichTxns } = F;
  const { normaliseTxns } = await import("../src/lib/plaidNormalize.js");
  let A = null;
  try { A = loadApp(["callPlaid", "backgroundRefresh"], { env: { VITE_IAP_ENABLED: "true" } }); } catch (e) { t.ok(false, `App.jsx bundles: ${describe(e)}`); }
  t.eq([F.ENRICH_BATCH_ROWS, F.ENRICH_BODY_LIMIT, F.ENRICH_NAME_MAX], [100, 150000, 300], "0a the limits: 100 rows, 150,000 bytes, names of 300 characters");

  const accounts = [
    { id: "acc_chq", institution: "Synthetic Bank" },
    { id: "acc_visa", institution: "Synthetic Bank" },
    { id: "acc_manual", institution: "Manual" },
  ];
  const rawTxn = (i, name) => ({
    id: `txn_${String(i).padStart(4, "0")}_synthetic_plaid_transaction_identifier`,
    date: `2026-11-${String(1 + (i % 28)).padStart(2, "0")}`,
    name: name ?? `POS PURCHASE ${i} SYNTHETIC MERCHANT NAME LONG ENOUGH TO LOOK LIKE A REAL BANK DESCRIPTOR #${100000 + i}`,
    amount: (i % 9 === 0 ? -1 : 1) * (12.34 + i), category: "FOOD_AND_DRINK", pending: false,
    account_id: i % 2 ? "acc_visa" : "acc_chq", currency: "CAD", logo_url: `https://logos.example.invalid/${i}.png`,
  });
  const NOW = new Date("2026-11-30T12:00:00");
  const raw = Array.from({ length: 700 }, (_, i) => rawTxn(i));
  const txns = normaliseTxns(raw, NOW);
  txns.push({ ...txns[0], id: "txn_pending", pending: true });
  txns.push({ ...txns[1], id: "txn_manual", account_id: "acc_manual" });

  // A fake server for enrichTxns' callPlaid: records each request; answers per `answer(callNo, rows)`.
  const clean = (x) => ({ id: x.id, name: `Clean ${String(x.id).slice(4, 8)}`, logo: `https://logo.invalid/${String(x.id).slice(4, 8)}`, category_primary: "FOOD_AND_DRINK", category_detailed: "FOOD_AND_DRINK_GROCERIES", location_city: "Toronto", location_region: "ON" });
  const makeFake = (answer = (n, rows) => ({ enriched: rows.map(clean) })) => {
    const calls = [];
    const fn = async (action, params, opts) => {
      calls.push({ action, rows: params.transactions, opts });
      const a = answer(calls.length, params.transactions);
      if (a instanceof Error) throw a;
      return a;
    };
    return { fn, calls };
  };

  // ── 1 + 2: through the REAL callPlaid, the body as it leaves the app ──
  if (A) {
    const realFetch = global.fetch;
    const bodies = [];
    global.fetch = async (url, init) => {
      bodies.push(init.body);
      const q = JSON.parse(init.body);
      if (utf8(init.body) > 200000) return { ok: false, status: 413, json: async () => ({ error: "Request too large" }) };
      return { ok: true, status: 200, json: async () => ({ enriched: q.transactions.map(clean) }) };
    };
    globalThis.Capacitor = { isNativePlatform: () => true, getPlatform: () => "ios" }; // a store build that sells: store_billing is added
    try {
      const errs = [];
      const out = await enrichTxns(txns, [], accounts, A.callPlaid, "jwt_synthetic", (e) => errs.push(e));
      const sent = bodies.map((b) => JSON.parse(b));
      t.eq(sent.length, 7, "1a 700 eligible transactions go out as 7 requests");
      t.ok(sent.every((q) => q.action === "enrich_transactions" && q.transactions.length <= 100 && q.store_billing === true), `1b each holds at most 100, and is the real body (store_billing included) (${sent.map((q) => q.transactions.length).join(", ")})`);
      t.ok(bodies.every((b) => utf8(b) < 150000), `1c every real body is under 150,000 bytes (largest ${Math.max(...bodies.map(utf8))})`);
      const ids = sent.flatMap((q) => q.transactions.map((x) => x.id));
      t.ok(ids.length === 700 && new Set(ids).size === 700, "1d all 700 sent, each once; pending and manual not sent");
      const src = new Map(txns.map((x) => [x.id, x]));
      t.ok(sent.every((q) => q.transactions.every((x) => JSON.stringify(Object.keys(x).sort()) === FOUR)), "2a every row sent has exactly id, name, amount and currency");
      t.ok(sent.every((q) => q.transactions.every((x) => { const s = src.get(x.id); return s && x.name === s.name && x.amount === s.amount && x.currency === s.currency; })), "2b every row sent carries its own name, amount and currency");
      t.ok(errs.length === 0 && out.length === txns.length && out.filter((x) => x.enriched).length === 700, "1e no error, every transaction back, all 700 enriched");

      // Long names full of characters that grow when JSON-escaped: quotes, backslashes, control characters, lone
      // surrogates (6 bytes each as \udXXX), plus emoji (4 bytes). 700 rows with ~2,100-character names: 100 of them cut to
      // 300 characters would be about 190,000 bytes, so only the size rule keeps each request under 150,000.
      bodies.length = 0;
      const nasty = (i) => `"\\😀é${i}` + "\u0001\ud800\u001f".repeat(700); // ~2,100 characters, nearly all 6 bytes escaped
      const longRaw = Array.from({ length: 700 }, (_, i) => rawTxn(i, nasty(i)));
      const longTxns = normaliseTxns(longRaw, NOW);
      const errs2 = [];
      const out2 = await enrichTxns(longTxns, [], accounts, A.callPlaid, "jwt", (e) => errs2.push(e));
      const sent2 = bodies.map((b) => JSON.parse(b));
      t.ok(bodies.length > 7 && bodies.every((b) => utf8(b) < 150000), `1f long escaped names: ${bodies.length} requests, each under 150,000 bytes (largest ${Math.max(...bodies.map(utf8))})`);
      t.ok(sent2.every((q) => q.transactions.length <= 100) && sent2.flatMap((q) => q.transactions).length === 700, "1g still at most 100 a request, all 700 sent once");
      t.ok(sent2.every((q) => q.transactions.every((x) => Array.from(x.name).length <= 300 && longTxns.find((o) => o.id === x.id).name.startsWith(x.name))), "1h each name is cut to 300 characters, from its start");
      t.ok(errs2.length === 0 && out2.every((x, i) => x.enriched && x.name === `Clean ${x.id.slice(4, 8)}` && x.enrichedFrom?.name === longTxns[i].name), "1i all answered; enrichedFrom keeps the bank's full name");

      // One row too big on its own (a giant id): skipped, the others still go, it comes back unmarked.
      bodies.length = 0;
      const giant = { ...txns[2], id: "x".repeat(160000) };
      const mixed = [txns[0], giant, txns[4]];
      const out3 = await enrichTxns(mixed, [], accounts, A.callPlaid, "jwt");
      const sent3 = bodies.map((b) => JSON.parse(b));
      t.ok(sent3.length === 1 && sent3[0].transactions.map((x) => x.id).join() === [txns[0].id, txns[4].id].join(), "1j a row too big alone is not sent, the others go");
      t.ok(JSON.stringify(out3[1]) === JSON.stringify(giant) && out3[0].enriched && out3[2].enriched, "1k it comes back exactly as it was, unmarked; the others are enriched");
    } catch (e) { t.ok(false, `1-2 callPlaid: ${describe(e)}`); } finally { global.fetch = realFetch; delete globalThis.Capacitor; }
  }

  // ── 3: failures ──
  {
    const { fn, calls } = makeFake((n, rows) => (n === 3 ? new Error("Plaid error") : n === 5 ? {} : n === 6 ? { enriched: [] } : { enriched: rows.map(clean) }));
    const errs = [];
    const before = JSON.stringify(txns);
    const out = await enrichTxns(txns, [], accounts, fn, "jwt", (e) => errs.push(e));
    t.eq(calls.length, 7, "3a an error, a missing array and an empty array do not stop the other requests");
    t.eq(out.map((x) => x.id), txns.map((x) => x.id), "3b same transactions, same order, none lost");
    const unanswered = new Set([2, 4, 5].flatMap((i) => (calls[i] ? calls[i].rows : []).map((x) => x.id)));
    const left = out.filter((x) => unanswered.has(x.id));
    t.ok(left.length === 300 && left.every((x) => JSON.stringify(x) === JSON.stringify(txns.find((o) => o.id === x.id))), "3c the 300 in the error, missing-array and empty-array requests come back exactly as they went in, unmarked");
    t.eq(out.filter((x) => x.enriched).length, 400, "3d the other 400 keep their results");
    t.eq(errs.length, 1, "3e reported once, not per request");
    t.eq(JSON.stringify(txns), before, "3f the input list is not changed");
    // Next run with that result stored: the 300 are tried again, the 400 are not.
    const again = makeFake();
    await enrichTxns(normaliseTxns(raw, NOW), out, accounts, again.fn, "jwt");
    const retried = again.calls.flatMap((c) => c.rows);
    t.ok(retried.length === 300 && retried.every((x) => unanswered.has(x.id)), `3g the next run tries only those 300 again (${retried.length})`);
  }
  {
    const errs = [];
    const out = await enrichTxns(txns, [], accounts, async () => ({}), "jwt", (e) => errs.push(e));
    t.ok(JSON.stringify(out) === JSON.stringify(txns) && errs.length === 1, "3h a missing array everywhere: list unchanged, reported once");
    const errs2 = [];
    const out2 = await enrichTxns(txns, [], accounts, async () => ({ enriched: [] }), "jwt", (e) => errs2.push(e));
    t.ok(JSON.stringify(out2) === JSON.stringify(txns) && errs2.length === 0, "3i an empty array everywhere (plaid.js caught a Plaid failure): list unchanged, nothing marked, not reported");
    const errs3 = [];
    const out3 = await enrichTxns(txns, [], accounts, async () => { throw new Error("offline"); }, "jwt", (e) => errs3.push(e));
    t.ok(JSON.stringify(out3) === JSON.stringify(txns) && errs3.length === 1, "3j every request failing: list unchanged, reported once");
  }
  {
    // Part of a request answered: only the rows in the answer take a result.
    const { fn } = makeFake((n, rows) => ({ enriched: rows.filter((_, i) => i % 2 === 0).map(clean) }));
    const out = await enrichTxns(txns.slice(0, 10), [], accounts, fn, "jwt");
    t.ok(out.filter((x) => x.enriched).length === 5 && out.filter((x, i) => i % 2 === 1).every((x, j) => JSON.stringify(x) === JSON.stringify(txns[2 * j + 1])), "3k rows left out of the answer come back unmarked");
    // A real "no match" (plaid.js: the description as the name, no logo) is an answer: marked, the bank name kept.
    const longName = "SYNTHETIC BANK DESCRIPTOR ".repeat(20); // 520 characters, cut to 300 when sent
    const one = [{ ...txns[0], name: longName }];
    const nm = makeFake((n, rows) => ({ enriched: rows.map((x) => ({ id: x.id, name: x.name, logo: null })) }));
    const outNm = await enrichTxns(one, [], accounts, nm.fn, "jwt");
    t.ok(outNm[0].enriched === true && outNm[0].name === longName && outNm[0].logo === txns[0].logo && outNm[0].enrichedFrom?.name === longName, "3l a real no-match is an answer: marked, and keeps the bank's full name and logo");
  }

  // ── 4: duplicate ids ──
  {
    const dupA = { ...txns[0] }, dupB = { ...txns[0], amount: 1.11 }; // the same id twice in one list
    const list = [dupA, txns[2], dupB, txns[4]];
    const { fn, calls } = makeFake((n, rows) => (n === 2 ? new Error("Plaid error") : { enriched: rows.map((x) => ({ ...clean(x), name: `Answer ${n}` })) }));
    const out = await enrichTxns(list, [], accounts, fn, "jwt", () => {});
    t.ok(calls.length === 2 && calls.every((c) => new Set(c.rows.map((x) => x.id)).size === c.rows.length), "4a the repeated id goes to a second request, never twice in one");
    t.ok(out[0].enriched && out[0].name === "Answer 1" && JSON.stringify(out[2]) === JSON.stringify(dupB), "4b request 1's answer lands only on its own row; the repeat, in the failed request 2, stays as it came");
    const both = makeFake((n, rows) => ({ enriched: rows.map((x) => ({ ...clean(x), name: `Answer ${n}` })) }));
    const out2 = await enrichTxns(list, [], accounts, both.fn, "jwt");
    t.ok(out2[0].name === "Answer 1" && out2[2].name === "Answer 2" && out2[2].amount === 1.11, "4c both answered: each row takes its own request's answer");
  }

  // ── 5: reuse only when the bank's name and amount are unchanged ──
  {
    const first = await enrichTxns(txns, [], accounts, makeFake().fn, "jwt");
    const fresh = normaliseTxns(raw, NOW);
    fresh[0] = { ...fresh[0], name: "CORRECTED BY THE BANK" }; // same id, new name
    fresh[2] = { ...fresh[2], amount: 99.99 };                  // same id, new amount
    fresh.push({ ...fresh[1], id: "txn_new_one", name: "NEW SYNTHETIC MERCHANT" });
    const { fn, calls } = makeFake();
    const out = await enrichTxns(fresh, first, accounts, fn, "jwt");
    t.eq(calls.flatMap((c) => c.rows.map((x) => x.id)).sort(), [fresh[0].id, fresh[2].id, "txn_new_one"].sort(), "5a a re-read sends only the corrected name, the corrected amount and the new one");
    t.ok(out.length === fresh.length && out.every((x) => x.enriched), "5b every transaction comes back enriched");
    const o5 = out[5], f5 = first.find((x) => x.id === fresh[5].id);
    t.eq([o5.name, o5.logo, o5.enrichCategory, o5.enrichCategoryDetailed, o5.enrichLocation, o5.enrichedFrom], [f5.name, f5.logo, f5.enrichCategory, f5.enrichCategoryDetailed, f5.enrichLocation, f5.enrichedFrom], "5c an unchanged one keeps what Enrich gave, carried onto the fresh copy");
    t.ok(out[0].enrichedFrom?.name === "CORRECTED BY THE BANK" && out[2].amount === 99.99 && out[2].enrichedFrom?.amount === 99.99, "5d the corrected ones record what they were enriched from now");
    const none = makeFake();
    await enrichTxns(normaliseTxns(raw, NOW), first, accounts, none.fn, "jwt");
    t.eq(none.calls.length, 0, "5e a re-read with nothing changed sends nothing");
    const legacy = first.map((x) => { const { enrichedFrom, ...rest } = x; return rest; }); // stored before enrichedFrom existed
    const lg = makeFake();
    await enrichTxns(normaliseTxns(raw, NOW), legacy, accounts, lg.fn, "jwt");
    t.eq(lg.calls.flatMap((c) => c.rows).length, 700, "5f rows stored without enrichedFrom cannot be checked, so they are sent again (once)");
  }

  // ── 6: the real backgroundRefresh and its merge ──
  if (A) {
    const realFetch = global.fetch;
    const enrichAsked = [];
    let bankTxns = raw.slice(0, 250);
    global.fetch = async (url, init) => {
      const q = JSON.parse(init.body);
      const ok = (json) => ({ ok: true, status: 200, json: async () => json });
      if (q.action === "get_accounts") return ok({ accounts: [
        { id: "acc_chq", name: "Chequing", type: "depository", subtype: "checking", mask: "0001", balance: { available: 500, current: 500, currency: "CAD" } },
        { id: "acc_visa", name: "Visa", type: "credit", subtype: "credit card", mask: "0002", balance: { available: 1000, current: 200, currency: "CAD" } },
      ] });
      if (q.action === "get_transactions") return ok({ transactions: bankTxns, removed: [], truncated: false, full: true, update_status: "HISTORICAL_UPDATE_COMPLETE" });
      if (q.action === "enrich_transactions") { enrichAsked.push(...q.transactions.map((x) => x.id)); return ok({ enriched: q.transactions.map(clean) }); }
      return { ok: false, status: 404, json: async () => ({}) };
    };
    let state = { profile: { name: "Synthetic", country: "CA", province: "ON" }, incomes: [], bills: [], goals: [], debts: [], bankConnected: true, transactions: [],
      accounts: [{ id: "acc_chq", name: "Chequing", type: "depository", subtype: "checking", balance: 500, institution: "Synthetic Bank", _item: "item-1" }] };
    const setAppData = (fn) => { state = typeof fn === "function" ? fn(state) : fn; };
    try {
      await A.backgroundRefresh(true, setAppData, true, { items: [{ item_id: "item-1" }], force: true, jwt: "jwt", existingTxns: state.transactions });
      t.ok(enrichAsked.length === 250 && state.transactions.length === 250 && state.transactions.every((x) => x.enriched), `6a first full read: all 250 enriched and stored (${enrichAsked.length} sent, ${state.transactions.length} stored)`);
      // The weekly full re-read: the same 250 back as raw copies, one corrected by the bank, one new.
      enrichAsked.length = 0;
      bankTxns = raw.slice(0, 251).map((x, i) => (i === 7 ? { ...x, name: "CORRECTED DESCRIPTOR" } : x));
      await A.backgroundRefresh(true, setAppData, true, { items: [{ item_id: "item-1" }], force: true, jwt: "jwt", existingTxns: state.transactions });
      t.eq(enrichAsked.sort(), [raw[7].id, raw[250].id].sort(), "6b the re-read sends only the corrected one and the new one");
      const byId = new Map(state.transactions.map((x) => [x.id, x]));
      t.ok(state.transactions.length === 251 && state.transactions.every((x) => x.enriched && x.name.startsWith("Clean ")), "6c after the merge all 251 are stored with their clean names");
      t.ok(byId.get(raw[7].id)?.enrichedFrom?.name === "CORRECTED DESCRIPTOR" && byId.get(raw[3].id)?.enrichedFrom?.name === raw[3].name, "6d the corrected one records its new bank name; the others keep theirs");
    } catch (e) { t.ok(false, `6 backgroundRefresh: ${describe(e)}`); } finally { global.fetch = realFetch; }
  }

  // ── 7: the server guard and the call sites ──
  {
    const PLAID = read("netlify", "functions", "plaid.js");
    t.ok(/const MAX_BODY_BYTES = 200000;/.test(PLAID) && /> MAX_BODY_BYTES\) \{\s*return \{ statusCode: 413[\s\S]{0,120}Request too large/.test(PLAID),
      "7a plaid.js still refuses bodies over 200,000 characters with 413 Request too large (150,000 keeps well under it)");
    t.ok(/catch \(err\) \{\s*\/\/ Per-chunk failure[^\n]*\n\s*console\.warn\("Enrich chunk failed:"/.test(PLAID) && /name: et\.enrichments\?\.merchant_name \|\| et\.description \|\| null/.test(PLAID),
      "7b plaid.js: a failed Plaid chunk is left out of the answer, a no-match row comes back with its description (what 3i and 3l rely on)");
    const APP = read("src", "App.jsx");
    t.ok(/backgroundRefresh\(isPremium, setAppData, [^\n]*existingTxns: appData\?\.transactions \|\| \[\]/.test(APP), "7c the refresh passes the stored transactions");
    t.ok(/const newBank = linkIntentRef\.current !== "reconnect";[\s\S]{0,300}const enrichedReconnectTxns = await enrichLinkedTxns\(transactions, accounts, newBank, jwt\);/.test(APP)
      && /async function enrichLinkedTxns\(transactions, accounts, newBank, jwt\) \{\s*const stored = newBank \? \[\] : storedTxnsForAccounts\(loadState\(\)\?\.appData\?\.transactions \|\| \[\], accounts\);/.test(APP),
      "7d connect and reconnect go through enrichLinkedTxns (run for real in 8k to 8n)");
  }

  // ── 8: round 3 ──
  const resetSession = typeof F._resetEnrichSessionForTests === "function" ? F._resetEnrichSessionForTests : () => {};
  {
    const base = txns.slice(0, 10);
    const first = await enrichTxns(base, [], accounts, makeFake().fn, "jwt");
    // 8a/8b: a correction to the currency alone, or the account alone, under the same id is sent again.
    const fresh = base.map((x) => ({ ...x }));
    fresh[0].currency = "USD";
    fresh[1].account_id = fresh[1].account_id === "acc_chq" ? "acc_visa" : "acc_chq";
    const { fn, calls } = makeFake();
    const out = await enrichTxns(fresh, first, accounts, fn, "jwt");
    t.eq(calls.flatMap((c) => c.rows.map((x) => x.id)).sort(), [fresh[0].id, fresh[1].id].sort(), "8a a currency-only and an account-only correction are sent again, and nothing else");
    t.ok(out[0].enrichedFrom?.currency === "USD" && out[1].enrichedFrom?.account_id === fresh[1].account_id && out.slice(2).every((x, i) => x.enrichedFrom?.account_id === base[i + 2].account_id && x.enrichedFrom?.currency === "CAD"), "8b enrichedFrom records the name, amount, account and currency it was made from");
    // 8c: a pending or manual row that shares a cached id takes nothing from the cache and is not sent.
    const notEligible = [{ ...base[0], pending: true }, { ...base[1], account_id: "acc_manual" }];
    const ne = makeFake();
    const outNe = await enrichTxns(notEligible, first, accounts, ne.fn, "jwt");
    t.ok(ne.calls.length === 0 && JSON.stringify(outNe) === JSON.stringify(notEligible) && outNe.every((x) => !x.enriched && !x.enrichedFrom), "8c a pending row and a manual row sharing a cached id come back exactly as they came, with no enrichment");
  }
  {
    // 8d: Enrich's logo is kept apart from the bank's. Row 0 is a no-match (no logo from Enrich, the bank's logo
    // shows); row 1 is a match with Enrich's logo. The bank then sends new logos, with the same name and amount.
    const base = txns.slice(0, 2);
    const ENRICH_LOGO = "https://enrich-logo.invalid/match.png";
    const nm = makeFake((n, rows) => ({ enriched: [{ id: rows[0].id, name: rows[0].name, logo: null }, { ...clean(rows[1]), logo: ENRICH_LOGO }] }));
    const first = await enrichTxns(base, [], accounts, nm.fn, "jwt");
    t.ok(first[0].logo === base[0].logo && first[0].enrichLogo === null && first[1].logo === ENRICH_LOGO && first[1].enrichLogo === ENRICH_LOGO, "8d after a no-match the bank's logo shows and enrichLogo is null; a match stores Enrich's logo");
    const fresh = base.map((x, i) => ({ ...x, logo: `https://bank-logo.invalid/new-${i}.png` }));
    const none = makeFake();
    const out = await enrichTxns(fresh, first, accounts, none.fn, "jwt");
    t.ok(none.calls.length === 0 && out[0].logo === fresh[0].logo && out[0].enriched, "8e reused after a no-match: the bank's NEW logo shows, never the cached bank logo");
    t.ok(out[1].logo === ENRICH_LOGO && out[1].enrichLogo === ENRICH_LOGO, "8f reused after a match: Enrich's logo stays");
    const noBankLogo = await enrichTxns(base.map((x) => ({ ...x, logo: null })), first, accounts, makeFake().fn, "jwt");
    t.ok(noBankLogo[0].logo === null, "8g the bank drops its logo after a no-match: no cached bank logo comes back");
  }
  {
    // 8h: a row too big to send on its own is reported once per session, not once per refresh.
    resetSession();
    const giant = { ...txns[2], id: "y".repeat(160000) };
    const errs = [];
    await enrichTxns([txns[0], giant], [], accounts, makeFake().fn, "jwt", (e) => errs.push(e));
    await enrichTxns([txns[0], giant], [], accounts, makeFake().fn, "jwt", (e) => errs.push(e));
    t.ok(errs.length === 1 && /too large to send/.test(errs[0].message), `8h two refreshes with a too-big row: one report (${errs.length})`);
    resetSession();
    await enrichTxns([giant], [], accounts, makeFake().fn, "jwt", (e) => errs.push(e));
    t.eq(errs.length, 2, "8i a new session reports it again");
    resetSession();
  }
  {
    // 8j: rows stored by round 2 (enrichedFrom without account and currency) cannot be checked: sent again once.
    const first = await enrichTxns(txns.slice(0, 5), [], accounts, makeFake().fn, "jwt");
    const r2 = first.map((x) => ({ ...x, enrichedFrom: { name: x.enrichedFrom.name, amount: x.enrichedFrom.amount } }));
    const { fn, calls } = makeFake();
    await enrichTxns(txns.slice(0, 5), r2, accounts, fn, "jwt");
    t.eq(calls.flatMap((c) => c.rows).length, 5, "8j rows whose enrichedFrom lacks account and currency are sent again");
  }
  let L = null;
  try { L = loadApp(["enrichLinkedTxns"]); } catch (e) { t.ok(false, `8k enrichLinkedTxns is a top-level function in App.jsx: ${describe(e)}`); }
  if (L && L.enrichLinkedTxns) {
    // 8k-8n: the REAL enrichLinkedTxns from App.jsx (the connect/reconnect path), with the stored state in
    // localStorage and a fake server. The bank being reconnected has acc_chq and acc_visa. Stored: its own six rows,
    // enriched, and four rows of ANOTHER bank (acc_other) that share ids with this bank's fresh rows 6 to 9.
    const realFetch = global.fetch;
    const asked = [];
    global.fetch = async (url, init) => {
      const q = JSON.parse(init.body);
      if (q.action === "enrich_transactions") { asked.push(...q.transactions.map((x) => x.id)); return { ok: true, status: 200, json: async () => ({ enriched: q.transactions.map(clean) }) }; }
      return { ok: false, status: 404, json: async () => ({}) };
    };
    try {
      const bankAccounts = [{ id: "acc_chq", institution: "Synthetic Bank" }, { id: "acc_visa", institution: "Synthetic Bank" }];
      const fresh = txns.slice(0, 10);
      const own = await enrichTxns(fresh.slice(0, 6), [], accounts, makeFake().fn, "jwt");
      const enrichedOther = await enrichTxns(fresh.slice(6, 10), [], accounts, makeFake().fn, "jwt");
      const other = enrichedOther.map((x) => ({ ...x, account_id: "acc_other", name: "Other Bank Clean", enrichedFrom: { ...x.enrichedFrom, account_id: "acc_other" } }));
      L.store.set("flourish_v1", JSON.stringify({ appData: { transactions: [...own, ...other] } }));
      t.eq(F.storedTxnsForAccounts([...own, ...other], bankAccounts).map((x) => x.id), own.map((x) => x.id), "8k storedTxnsForAccounts keeps only the reconnected bank's rows");
      const out = await L.enrichLinkedTxns(fresh, bankAccounts, false, "jwt");
      t.eq(asked.slice().sort(), fresh.slice(6).map((x) => x.id).sort(), "8l reconnect: only the rows the other bank's stored rows shared ids with are sent; this bank's six are reused");
      t.ok(out.length === 10 && out.every((x) => x.enriched && x.name.startsWith("Clean ")) && out.slice(6).every((x) => x.account_id !== "acc_other" && x.name !== "Other Bank Clean"), "8m every row comes back on its own account; nothing from the other bank is carried");
      asked.length = 0;
      await L.enrichLinkedTxns(fresh, bankAccounts, true, "jwt");
      t.eq(asked.length, 10, "8n a new bank is enriched in full, whatever is stored");
    } catch (e) { t.ok(false, `8 enrichLinkedTxns: ${describe(e)}`); } finally { global.fetch = realFetch; }
  }

  t.summary("enrichBatches.test");
  setImmediate(() => process.exit(process.exitCode || 0));
})();
