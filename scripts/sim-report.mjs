#!/usr/bin/env node
// Turns the LP simulation's output (sim/results.jsonl, written by script/Simulate.s.sol) into the numbers in
// docs/PROOF.md and the chart sim/lp-net.svg. Every number in both comes from that file; nothing is typed in by
// hand. scripts/check-proof.mjs re-renders both and fails if either differs.
//
//   node scripts/sim-report.mjs     (npm run sim runs the simulation, then this)
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("..", import.meta.url);
export const RESULTS = "sim/results.jsonl";
export const CHART = "sim/lp-net.svg";
export const PROOF = "docs/PROOF.md";
export const PROOF_START = "<!-- sim:start: written by scripts/sim-report.mjs from sim/results.jsonl; do not edit by hand -->";
export const PROOF_END = "<!-- sim:end -->";
export const README = "README.md";
export const README_START = "<!-- sim:headline:start: written by scripts/sim-report.mjs from sim/results.jsonl; do not edit by hand -->";
export const README_END = "<!-- sim:headline:end -->";

const POOLS = ["static", "nametag", "nametag-rotate", "flat-1pct"];
const POOL_LABEL = { static: "static 0.30%", nametag: "Nametag", "nametag-rotate": "Nametag, blocked agents rotate", "flat-1pct": "flat 1.00%" };
const HOOKED = new Set(["nametag", "nametag-rotate"]);
const FLOWS = ["honest", "informed", "anonymous", "arbitrageur"];
const FLOW_LABEL = { honest: "honest agents", informed: "informed agent", anonymous: "anonymous traders", arbitrageur: "arbitrageur" };
const SETTINGS = { "news-2pct": "±2% news", "news-1pct": "±1% news" };

export function load() {
  return readFileSync(new URL(RESULTS, root), "utf8").trim().split("\n").map((l) => JSON.parse(l));
}

// ---------------------------------------------------------------- arithmetic (exact, in ntUSD base units)

const UNIT = 1_000_000n; // ntUSD has 6 decimals
const sum = (xs) => xs.reduce((a, b) => a + b, 0n);
/** Mean rounded half away from zero, in base units. */
const mean = (xs) => {
  const n = BigInt(xs.length);
  const s = sum(xs);
  return s >= 0n ? (2n * s + n) / (2n * n) : -((-2n * s + n) / (2n * n));
};
const min = (xs) => xs.reduce((a, b) => (b < a ? b : a));
const max = (xs) => xs.reduce((a, b) => (b > a ? b : a));
/** Whole ntUSD, rounded half away from zero, with a true minus sign and thousands separators. */
export function usd(base) {
  const whole = base >= 0n ? (2n * base + UNIT) / (2n * UNIT) : -((-2n * base + UNIT) / (2n * UNIT));
  const s = (whole < 0n ? -whole : whole).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return whole < 0n ? `−${s}` : s;
}
const count = (n) => n.toLocaleString("en-US");
const pct = (part, whole) => (whole === 0 ? "n/a" : `${((100 * part) / whole).toFixed(1).replace(/^-/, "−")}%`);

/** Per setting and pool: the per-run values everything else is computed from. */
function summarise(runs) {
  const out = {};
  for (const setting of Object.keys(SETTINGS)) {
    const rs = runs.filter((r) => r.setting === setting).map((r) => r.run);
    if (rs.length === 0) continue;
    const pools = {};
    for (const [i, name] of POOLS.entries()) {
      const ps = rs.map((r) => r.pools[i]);
      if (ps.some((p) => p.name !== name)) throw new Error(`pool ${i} is not ${name}`);
      const flow = (f, k) => ps.map((p) => BigInt(p.flows[f][k]));
      const total = (k) => ps.map((p) => sum(FLOWS.map((f) => BigInt(p.flows[f][k]))));
      const g = (k) => ps.reduce((a, p) => a + p.grades[k], 0);
      pools[name] = {
        net: Object.fromEntries(FLOWS.map((f) => [f, flow(f, "net")])),
        fees: Object.fromEntries(FLOWS.map((f) => [f, flow(f, "fees")])),
        trades: Object.fromEntries(FLOWS.map((f) => [f, ps.reduce((a, p) => a + p.flows[f].trades, 0)])),
        volume: Object.fromEntries(FLOWS.map((f) => [f, flow(f, "volume0")])),
        totalNet: total("net"),
        totalFees: total("fees"),
        named: ps.map((p) => BigInt(p.flows.honest.net) + BigInt(p.flows.informed.net)),
        grades: Object.fromEntries(Object.keys(ps[0].grades).map((k) => [k, g(k)])),
        series: ps[0].series.map((_, j) => mean(ps.map((p) => BigInt(p.series[j])))),
      };
    }
    out[setting] = { runs: rs, pools };
  }
  return out;
}

// ---------------------------------------------------------------- PROOF.md block

/** The measured comparison with the flat 1.00% pool (ADR-0007 addendum). */
function flatPoint(st, nt, fl, flatDiff) {
  const hGap = mean(nt.net.honest) - mean(fl.net.honest);
  const paidFl = mean(fl.fees.honest);
  const paidNt = mean(nt.fees.honest);
  // The discount is a fee gap, so test the fee gap, not the net gap, before calling the difference "mostly the discount".
  const feeGap = paidFl - paidNt;
  const mostlyDiscount = flatDiff < 0n && feeGap > 0n && Number(feeGap) / Number(-flatDiff) > 0.5;
  const blocked = Number(nt.grades.honestBlocked);
  const tiers =
    blocked === 0
      ? "The honest agents pay 1.00% in the flat pool, and in the Nametag pool 0.30% as enrolled agents or 0.05% inside an allowance they earned"
      : `The honest agents pay 1.00% in the flat pool. In the Nametag pool they pay 0.30% as enrolled agents or 0.05% inside an allowance they earned, and 1.00% once blocked (${count(blocked)} were)`;
  const head =
    flatDiff === 0n
      ? `- The flat 1.00% pool's LP and the Nametag pool's LP had the same mean net.`
      : `- Against the flat 1.00% pool, the honest agents' row is ${usd(hGap < 0n ? -hGap : hGap)} ntUSD ${hGap < 0n ? "lower" : "higher"} in the Nametag pool: ${pct(Number(hGap), Number(flatDiff))} of the difference between the two.`;
  const so =
    mostlyDiscount
      ? ` So, with the flow held fixed, a flat 1.00% pool earns the LP more than the Nametag pool, and the difference is mostly the lower fees Nametag charges enrolled agents. Nametag's case against a flat 1.00% pool is that named, benign flow would choose the cheaper fee, or avoid a pool that charges it 1.00%. The simulation holds flow fixed, so it does not test that.`
      : "";
  return `${head} ${tiers}: they paid ${usd(paidFl)} ntUSD in fees a run in the flat pool and ${usd(paidNt)} in the Nametag pool, ${pct(Number(paidFl - paidNt), Number(paidFl))} less. The arbitrageur's row was ${usd(mean(nt.net.arbitrageur))} in the Nametag pool and ${usd(mean(fl.net.arbitrageur))} in the flat pool, and the anonymous trader's ${usd(mean(nt.net.anonymous))} and ${usd(mean(fl.net.anonymous))}: both pay 1.00% in both pools. The informed agent's row was ${usd(mean(nt.net.informed))} and ${usd(mean(fl.net.informed))}.${so}`;
}

/** What the flat pool's informed agent did, when the news was too small to beat its fee. */
function flatSkip(fl) {
  const skipped = fl.grades.informedSkipped;
  if (skipped === 0) return "";
  return fl.trades.informed === 0
    ? ` In the flat 1.00% pool the news was never bigger than the 1.00% fee, so the informed agent skipped all ${count(skipped)} of its trades.`
    : ` In the flat 1.00% pool the informed agent skipped ${count(skipped)} trades where the news was not bigger than the 1.00% fee.`;
}

function headline(name, s) {
  const st = s.pools.static;
  const nt = s.pools.nametag;
  const rt = s.pools["nametag-rotate"];
  const fl = s.pools["flat-1pct"];
  const n = s.runs.length;
  const c = s.runs[0].config;
  const diff = mean(nt.totalNet) - mean(st.totalNet);
  const arbDiff = mean(nt.net.arbitrageur) - mean(st.net.arbitrageur);
  const anonDiff = mean(nt.net.anonymous) - mean(st.net.anonymous);
  const namedSt = mean(st.named);
  const namedNt = mean(nt.named);
  const lossSt = mean(st.totalFees) - mean(st.totalNet);
  const lossNt = mean(nt.totalFees) - mean(nt.totalNet);
  const honestSaved = mean(st.fees.honest) - mean(nt.fees.honest);
  const flatDiff = mean(nt.totalNet) - mean(fl.totalNet);
  // "did better than X by …" or "worse", with the runs that agree; a zero mean difference says so instead.
  const versus = (d, a, b, what) => {
    const up = a.filter((x, i) => x > b[i]).length;
    const down = a.filter((x, i) => x < b[i]).length;
    if (d === 0n) return `had the same mean net result as ${what}, and was better in ${count(up)} and worse in ${count(down)} of ${count(n)} runs`;
    return d > 0n
      ? `did better than ${what} by ${usd(d)} ntUSD a run on average, and better in ${count(up)} of ${count(n)} runs`
      : `did worse than ${what} by ${usd(-d)} ntUSD a run on average, and worse in ${count(down)} of ${count(n)} runs`;
  };
  const lossFl = mean(fl.totalFees) - mean(fl.totalNet);
  const abs = (d) => (d >= 0n ? d : -d);
  const lines = [];
  lines.push(
    `**${SETTINGS[name]}.** Over ${count(n)} runs of ${count(c.blocks)} blocks each, the LP's net result was a mean of ${usd(mean(st.totalNet))} ntUSD a run in the static 0.30% pool, ${usd(mean(nt.totalNet))} in the Nametag pool and ${usd(mean(fl.totalNet))} in the flat 1.00% pool (runs ranged from ${usd(min(st.totalNet))} to ${usd(max(st.totalNet))}, from ${usd(min(nt.totalNet))} to ${usd(max(nt.totalNet))}, and from ${usd(min(fl.totalNet))} to ${usd(max(fl.totalNet))}). The Nametag pool's LP ${versus(diff, nt.totalNet, st.totalNet, "the static pool's")}. It ${versus(flatDiff, nt.totalNet, fl.totalNet, "the flat pool's")}.`,
  );
  if (diff !== 0n) {
    lines.push(
      `- Of the difference from the static pool, ${usd(arbDiff)} ntUSD (${pct(Number(arbDiff), Number(diff))}) is the arbitrageur's row, ${usd(anonDiff)} (${pct(Number(anonDiff), Number(diff))}) the anonymous trader's and ${usd(namedNt - namedSt)} (${pct(Number(namedNt - namedSt), Number(diff))}) the named flow's. The first two pay the anonymous 1.00% instead of 0.30%, and the arbitrageur trades less often. The anonymous trader's part holds only if that flow stays at 1.00% (SPEC section 5). So this gain comes from charging unnamed flow 1.00%, not from grading.`,
    );
    lines.push(flatPoint(st, nt, fl, flatDiff));
    const losses = [lossSt, lossNt, lossFl];
    const spread = max(losses) - min(losses);
    const apart = lossSt === 0n ? 0 : Number(spread) / Number(abs(lossSt));
    const skipped = nt.grades.informedSkipped;
    const loss = (x, f) => mean(x.fees[f]) - mean(x.net[f]);
    const why =
      skipped === 0
        ? " With the flow held fixed, the informed agent's trades still happen in every pool."
        : ` Once blocked, the informed agent skipped ${count(skipped)} trades in the Nametag pool, and the LP's markout loss to it fell from ${usd(loss(st, "informed"))} to ${usd(loss(nt, "informed"))} ntUSD a run; its markout loss to the arbitrageur went from ${usd(loss(st, "arbitrageur"))} to ${usd(loss(nt, "arbitrageur"))}.`;
    lines.push(
      `- Before fees, the LP lost ${usd(lossSt)} ntUSD to price moves (its markout loss) in the static pool, ${usd(lossNt)} in the Nametag pool and ${usd(lossFl)} in the flat pool${apart < 0.05 ? `, within ${pct(Number(spread), Number(abs(lossSt)))} of each other. So the differences between the pools are fee income, not smaller losses.` : "."}${why}${flatSkip(fl)}`,
    );
  }
  lines.push(
    `- On the named flow alone (honest agents and the informed agent), the LP's net was ${usd(namedSt)} ntUSD in the static pool and ${usd(namedNt)} in the Nametag pool, ${namedNt >= namedSt ? "higher" : "lower"} by ${usd(namedNt >= namedSt ? namedNt - namedSt : namedSt - namedNt)}. The honest agents paid ${usd(honestSaved)} ntUSD less in fees (${pct(Number(honestSaved), Number(mean(st.fees.honest)))} of what they paid in the static pool), and with the same flow that discount comes out of the LP's income. The informed agent's row moved from ${usd(mean(st.net.informed))} to ${usd(mean(nt.net.informed))} ntUSD when, once blocked, it traded with no name at 1.00%, and to ${usd(mean(rt.net.informed))} when it came back under new identities instead.`,
  );
  const saved = mean(nt.net.informed) - mean(st.net.informed);
  if (saved > 0n) {
    const kept = Number(mean(rt.net.informed) - mean(st.net.informed)) / Number(saved);
    lines.push(
      kept < 0.1
        ? `- When the informed agent came back under a new identity each time it was blocked, the LP lost to it about what it loses in the static pool: ${usd(mean(rt.net.informed))} ntUSD a run in \`nametag-rotate\`, against ${usd(mean(st.net.informed))}. Identity rotation, which costs nothing on Sepolia, cancels the hook's protection from informed flow (SPEC section 5).`
        : `- Coming back under a new identity each time it was blocked kept ${pct(Math.round(kept * 1000), 1000)} of what blocking the informed agent saved the LP.`,
    );
  }
  const hv = mean(nt.volume.honest);
  const hn = mean(nt.net.honest);
  if (namedNt < namedSt) {
    lines.push(
      hn > 0n && hv > 0n
        ? `- At the honest agents' measured LP net per ntUSD traded in the Nametag pool, their volume there would have to be ${pct(Number(namedSt - namedNt), Number(hn))} higher for the named flow to earn the LP what it earns in the static pool${flatDiff < 0n ? `, and ${pct(Number(-flatDiff), Number(hn))} higher for the Nametag pool's LP to earn what the flat pool's LP earns if the flat pool keeps its flow` : ""}. The simulation keeps volume fixed (SPEC section 5), so it does not show whether a lower fee brings that volume, or whether a 1.00% fee drives it away.`
        : `- The honest agents' LP net in the Nametag pool is not positive, so more of their volume would not close the gap.`,
    );
  }
  const g = nt.grades;
  lines.push(
    `- Grading in the Nametag pool: ${count(g.honestToxic)} of ${count(g.honestGraded)} honest trades graded toxic (a false-toxic rate of ${pct(g.honestToxic, g.honestGraded)}), and ${count(g.honestBlocked)} of ${count(n * c.honest)} honest agents were blocked. ${count(g.informedToxic)} of ${count(g.informedGraded)} of the informed agent's named trades graded toxic (${pct(g.informedToxic, g.informedGraded)}); it was blocked in ${count(g.informedBlocked)} of ${count(n)} runs. ${pct(g.honestTrusted, g.honestNamedTrades)} of the honest agents' named trades were priced TRUSTED (0.05%).`,
  );
  return lines.join("\n");
}

function table(name, s) {
  const p = POOLS.map((k) => s.pools[k]);
  const row = (label, cells) => `| ${label} | ${cells.join(" | ")} |`;
  const rows = [
    `| ${SETTINGS[name]}, mean of ${count(s.runs.length)} runs, ntUSD | ${POOLS.map((k) => POOL_LABEL[k]).join(" | ")} |`,
    `|---|${POOLS.map(() => "---:").join("|")}|`,
  ];
  for (const f of FLOWS) rows.push(row(`LP net from the ${FLOW_LABEL[f]}`, p.map((x) => usd(mean(x.net[f])))));
  rows.push(row("**LP net, all flow**", p.map((x) => `**${usd(mean(x.totalNet))}**`)));
  rows.push(row("lowest and highest run", p.map((x) => `${usd(min(x.totalNet))} to ${usd(max(x.totalNet))}`)));
  rows.push(row(`trades a run: ${FLOWS.map((f) => FLOW_LABEL[f]).join(" / ")}`, p.map((x) => FLOWS.map((f) => count(Math.round(x.trades[f] / s.runs.length))).join(" / "))));
  rows.push(row("LP fees, all flow", p.map((x) => usd(mean(x.totalFees)))));
  rows.push(row("LP markout loss, all flow (fees minus net)", p.map((x) => usd(mean(x.totalFees) - mean(x.totalNet)))));
  rows.push(row("fees the honest agents paid", p.map((x) => usd(mean(x.fees.honest)))));
  rows.push(row("fees the informed agent paid", p.map((x) => usd(mean(x.fees.informed)))));
  const hooked = (fn, noHook = () => "n/a") => POOLS.map((k) => (HOOKED.has(k) ? fn(s.pools[k]) : noHook(s.pools[k])));
  rows.push(row("honest trades graded toxic (false-toxic rate)", hooked((x) => `${count(x.grades.honestToxic)} of ${count(x.grades.honestGraded)} (${pct(x.grades.honestToxic, x.grades.honestGraded)})`)));
  rows.push(row("honest agents blocked", hooked((x) => count(x.grades.honestBlocked))));
  rows.push(row("informed named trades graded toxic", hooked((x) => `${count(x.grades.informedToxic)} of ${count(x.grades.informedGraded)} (${pct(x.grades.informedToxic, x.grades.informedGraded)})`)));
  rows.push(row("times the informed agent was blocked", hooked((x) => count(x.grades.informedBlocked))));
  rows.push(row("informed trades skipped (news not above the 1.00% fee it faces)", hooked((x) => count(x.grades.informedSkipped), (x) => count(x.grades.informedSkipped))));
  rows.push(row("honest named trades priced TRUSTED", hooked((x) => pct(x.grades.honestTrusted, x.grades.honestNamedTrades))));
  rows.push(row("entries expired ungraded", hooked((x) => count(x.grades.expired))));
  return rows.join("\n");
}

function settingsLine(runs) {
  const c = runs[0].run.config;
  const p = runs[0].run.params;
  const ppb = (x) => `${(x / 1e7).toFixed(2).replace(/\.?0+$/, "")}%`;
  return [
    `Settings, from [ADR-0007](decisions/ADR-0007-lp-simulation.md), which says they were fixed before the first full run. That is our own account: git first shows them in the same commits as the results. They are: `
    + `${count(c.blocks)} blocks a run, then ${c.tail} with only the arbitrageur and the keeper; markout ${c.horizon} blocks after each swap; fair-price steps uniform within ±${ppb(c.diffusionPpb)} a block; news in ${(c.newsPpm / 1e4).toFixed(0)}% of blocks; ${c.honest} honest agents and one anonymous trader, each trading in ${(c.honestPpm / 1e4).toFixed(0)}% of blocks, ${usd(BigInt(c.sizeMin))} to ${usd(BigInt(c.sizeMax))} ntUSD; the informed agent trades ${usd(BigInt(c.informedSize))} ntUSD one block before each piece of news.`,
    `Hook parameters, the live hook's (\`node scripts/check-proof.mjs\` compares them): fees ${p.feeAnon} / ${p.feeBase} / ${p.feeTrusted}, W ${p.W}, θ ${p.thetaBps} bps, K ${p.K}, M ${p.M}, GOOD ${p.GOOD}, FLOOR ${p.FLOOR}, REWARD ${p.REWARD}, PENALTY ${p.PENALTY}, scoreMax ${p.scoreMax}, C ${p.C}, R ${p.R}, minAmount0 ${usd(BigInt(p.minAmount0))} ntUSD. Pools start at the live pool's price and liquidity (${runs[0].run.liquidity}).`,
  ].join("\n\n");
}

// ---------------------------------------------------------------- README block (short; PROOF.md has the rest)

/** The README's short version: the LP's mean net in each setting, and three lines a reader can check in PROOF.md. */
function brief(s) {
  const names = Object.keys(s);
  const at = (name) => {
    const x = s[name];
    const st = x.pools.static;
    const nt = x.pools.nametag;
    const fl = x.pools["flat-1pct"];
    const wins = (a, b) => a.filter((v, i) => v > b[i]).length;
    return {
      x, st, nt, fl, rt: x.pools["nametag-rotate"], n: x.runs.length, label: SETTINGS[name],
      diff: mean(nt.totalNet) - mean(st.totalNet),
      beatStatic: wins(nt.totalNet, st.totalNet),
      flatBeat: wins(fl.totalNet, nt.totalNet),
    };
  };
  const all = names.map(at);
  const sumOf = (f) => all.reduce((a, r) => a + f(r), 0);
  const each = (f) => all.map((r) => `${f(r)} with ${r.label}`).join(" and ");
  const first = all[0];
  const lines = [
    `${count(first.n)} runs in each of ${all.length === 2 ? "two settings" : `${count(all.length)} settings`}, ${count(first.x.runs[0].config.blocks)} blocks a run, with the live hook's parameters:`,
    "",
    "| LP's net result per run, mean, ntUSD | Static 0.30% pool | Nametag pool | Flat 1.00% pool |",
    "|---|---|---|---|",
    ...all.map((r) => `| ${r.label} | ${usd(mean(r.st.totalNet))} | ${usd(mean(r.nt.totalNet))} | ${usd(mean(r.fl.totalNet))} |`),
    "",
  ];
  if (all.every((r) => r.diff > 0n)) {
    const r = first;
    const unnamed = mean(r.nt.net.arbitrageur) - mean(r.st.net.arbitrageur) + (mean(r.nt.net.anonymous) - mean(r.st.net.anonymous));
    lines.push(
      `- Nametag's LP beat the static pool's in ${count(sumOf((r) => r.beatStatic))} of ${count(sumOf((r) => r.n))} runs (${each((r) => `${count(r.beatStatic)} of ${count(r.n)}`)}), by ${all.map((r) => usd(r.diff)).join(" and ")} ntUSD a run on average. The gain comes from charging unnamed flow 1.00% instead of 0.30%: with ${r.label}, the arbitrageur's and the anonymous trader's rows add ${usd(unnamed)} ntUSD a run, and the named flow's row ${usd(r.diff - unnamed)}.`,
    );
  } else {
    lines.push(`- Against the static pool, Nametag's LP did better in ${each((r) => `${count(r.beatStatic)} of ${count(r.n)} runs`)}.`);
  }
  lines.push(
    `- A flat 1.00% pool's LP beat Nametag's in ${count(sumOf((r) => r.flatBeat))} of ${count(sumOf((r) => r.n))} runs, because enrolled agents pay Nametag 0.30% or 0.05%. Nametag bets that those agents would choose the cheaper pool. The simulation holds flow fixed, so it does not test that bet.`,
  );
  const g = (r) => r.nt.grades;
  const honestBlocked = sumOf((r) => g(r).honestBlocked);
  const r = first;
  const saved = mean(r.nt.net.informed) - mean(r.st.net.informed);
  const kept = saved > 0n ? Number(mean(r.rt.net.informed) - mean(r.st.net.informed)) / Number(saved) : 1;
  lines.push(
    `- Grading blocked the informed agent in ${each((r) => `${count(g(r).informedBlocked)} of ${count(r.n)} runs`)}, and graded ${all.map((r) => pct(g(r).informedToxic, g(r).informedGraded)).join(" and ")} of its named trades toxic. ${all.map((r) => pct(g(r).honestToxic, g(r).honestGraded)).join(" and ")} of honest trades graded toxic, and ${honestBlocked === 0 ? "no honest agent was" : `${count(honestBlocked)} honest agents were`} blocked.` +
      (saved > 0n && kept < 0.1
        ? ` An informed agent that comes back under a new identity each time cancels that protection: with ${r.label} the LP lost ${usd(-mean(r.rt.net.informed))} ntUSD a run to it, against ${usd(-mean(r.st.net.informed))} in the static pool.`
        : ""),
  );
  return lines.join("\n");
}

export function render(runs) {
  const s = summarise(runs);
  const parts = [PROOF_START, "", settingsLine(runs), ""];
  for (const name of Object.keys(s)) parts.push(headline(name, s[name]), "", table(name, s[name]), "");
  parts.push(`![LP net by flow, ${SETTINGS["news-2pct"]}](../${CHART})`, "", PROOF_END);
  const readme = [
    README_START,
    "",
    brief(s),
    "",
    `![LP net by flow, ${SETTINGS["news-2pct"]}](${CHART})`,
    "",
    "The chart shows the ±2% setting. The method, the per-flow tables for both settings and what the simulation leaves out are in [docs/PROOF.md](docs/PROOF.md#the-lp-simulation).",
    "",
    README_END,
  ].join("\n");
  return { block: parts.join("\n"), readme, svg: chart(s["news-2pct"]) };
}

/** Replaces the text between `start` and `end` (markers included) in `text`. */
export function splice(text, start, end, block, file) {
  const i = text.indexOf(start);
  const j = text.indexOf(end);
  if (i < 0 || j < i) throw new Error(`${file} has no ${start} ... ${end} block`);
  return text.slice(0, i) + block + text.slice(j + end.length);
}

// ---------------------------------------------------------------- chart: LP net by flow, grouped bars

const COLORS = { static: "#257de0", nametag: "#f47230", "nametag-rotate": "#00b894", "flat-1pct": "#f2a600" }; // validated in this order, light surface
const INK = "#191919";
const INK2 = "#666666";
const GRID = "#e6e6e6";
const SURFACE = "#ffffff";
const FONT = "-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif";
const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A bar from the zero line x0 to x, with 4px rounded corners on its data end only. */
function bar(x0, x, y, h, color, title) {
  const r = Math.min(4, Math.abs(x - x0), h / 2);
  const d = x >= x0
    ? `M${x0},${y}H${x - r}Q${x},${y} ${x},${y + r}V${y + h - r}Q${x},${y + h} ${x - r},${y + h}H${x0}Z`
    : `M${x0},${y}H${x + r}Q${x},${y} ${x},${y + r}V${y + h - r}Q${x},${y + h} ${x + r},${y + h}H${x0}Z`;
  return `<path d="${d}" fill="${color}"><title>${esc(title)}</title></path>`;
}

function chart(s) {
  if (!s) return "";
  const rows = [...FLOWS.map((f) => ({ label: FLOW_LABEL[f], v: (k) => mean(s.pools[k].net[f]) })), { label: "all flow", v: (k) => mean(s.pools[k].totalNet), total: true }];
  const values = rows.flatMap((r) => POOLS.map((k) => Number(r.v(k)) / 1e6));
  const step = 1000;
  // Room past the longest bar for its value label, so a label never runs into the row names.
  let lo = Math.floor(Math.min(0, ...values) / step) * step;
  let hi = Math.ceil(Math.max(0, ...values) / step) * step;
  if (Math.min(0, ...values) - lo < step / 2) lo -= step;
  if (hi - Math.max(0, ...values) < step / 4) hi += step;
  const W = 760, left = 150, right = 70, top = 92, barH = 12, gap = 2, group = POOLS.length * (barH + gap) - gap, band = group + 22;
  const H = top + rows.length * band + 40;
  const x = (v) => left + ((v - lo) / (hi - lo)) * (W - left - right);
  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${FONT}" role="img" aria-labelledby="t d">`);
  out.push(`<title id="t">LP net result by flow, ${SETTINGS["news-2pct"]}, mean of ${s.runs.length} simulated runs</title>`);
  out.push(`<desc id="d">Grouped bars, in ntUSD, for the static 0.30% pool, the two Nametag pools and the flat 1.00% pool. The same numbers are in the table in docs/PROOF.md.</desc>`);
  out.push(`<rect width="${W}" height="${H}" fill="${SURFACE}"/>`);
  out.push(`<text x="16" y="28" font-size="16" font-weight="600" fill="${INK}">What the LP made or lost, by who traded (${SETTINGS["news-2pct"]})</text>`);
  out.push(`<text x="16" y="48" font-size="12" fill="${INK2}">Mean of ${s.runs.length} simulated runs of ${count(s.runs[0].config.blocks)} blocks, ntUSD, fees included, marked ${s.runs[0].config.horizon} blocks after each swap. Same flow in every pool.</text>`);
  let lx = 16;
  for (const k of POOLS) {
    out.push(`<rect x="${lx}" y="62" width="12" height="12" rx="2" fill="${COLORS[k]}"/>`);
    out.push(`<text x="${lx + 18}" y="72" font-size="12" fill="${INK}">${esc(POOL_LABEL[k])}</text>`);
    lx += 30 + POOL_LABEL[k].length * 6.6;
  }
  for (let v = lo; v <= hi; v += step) {
    out.push(`<line x1="${x(v)}" x2="${x(v)}" y1="${top - 6}" y2="${H - 34}" stroke="${v === 0 ? INK2 : GRID}" stroke-width="1"/>`);
    out.push(`<text x="${x(v)}" y="${H - 18}" font-size="11" fill="${INK2}" text-anchor="middle">${v === 0 ? "0" : usd(BigInt(v) * UNIT)}</text>`);
  }
  rows.forEach((r, i) => {
    const y0 = top + i * band;
    out.push(`<text x="${left - 12}" y="${y0 + group / 2 + 4}" font-size="12" font-weight="${r.total ? 600 : 400}" fill="${INK}" text-anchor="end">${esc(r.label)}</text>`);
    POOLS.forEach((k, j) => {
      const v = Number(r.v(k)) / 1e6;
      const y = y0 + j * (barH + gap);
      out.push(bar(x(0), x(v), y, barH, COLORS[k], `${POOL_LABEL[k]}, ${r.label}: ${usd(r.v(k))} ntUSD`));
      const tx = v >= 0 ? x(v) + 4 : x(v) - 4;
      out.push(`<text x="${tx}" y="${y + barH - 2}" font-size="10" fill="${INK}" text-anchor="${v >= 0 ? "start" : "end"}">${usd(r.v(k))}</text>`);
    });
  });
  out.push("</svg>");
  return out.join("\n") + "\n";
}

// ---------------------------------------------------------------- write

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { block, readme, svg } = render(load());
  writeFileSync(new URL(CHART, root), svg);
  for (const [file, start, end, text] of [[PROOF, PROOF_START, PROOF_END, block], [README, README_START, README_END, readme]]) {
    const path = new URL(file, root);
    writeFileSync(path, splice(readFileSync(path, "utf8"), start, end, text, file));
  }
  console.log(`wrote ${CHART} and the simulation blocks in ${PROOF} and ${README}`);
}
