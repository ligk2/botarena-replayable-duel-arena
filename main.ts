// BotArena — build entrypoint (Node 22, no dependencies, no build step).
// Writes game/, screenshots/ and dossier.json to /output (or argv[2]).
// The engine below is the same deterministic engine the browser app ships,
// so the dossier's hashes match what the app replays.
import { mkdirSync, writeFileSync, copyFileSync, existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

/* ---------- deterministic core (mirrors game/index.html) ---------- */
function hashString(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function logHash(text) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
}
const ORDERS_PER_LEG = 30, START_CAPACITY = 24, COST_PER_UNIT = 3;

function makeOrders(seed) {
  const rng = mulberry32(hashString("orders:" + seed));
  const orders = [];
  for (let i = 0; i < ORDERS_PER_LEG; i++) {
    const size = 1 + Math.floor(rng() * 5);
    const cost = COST_PER_UNIT * size;
    const ceiling = Math.min(28, Math.max(8, cost + 3 + Math.floor(rng() * 10)));
    orders.push({ index: i, size, ceiling, cost });
  }
  return orders;
}
function clampBid(state, margin) {
  const { size, ceiling, cost } = state.order;
  if (state.capacityLeft < size) return null;
  const bid = cost + Math.max(1, margin);
  return bid <= ceiling ? bid : null;
}
const BOTS = [
  { id: "sprint", name: "Sprint", make: (v) => (s) => {
      if (s.capacityLeft < s.order.size) return null;
      if (s.capacityLeft <= 6 && s.order.size >= 4 && s.ordersLeft > 6) return null;
      return clampBid(s, 2 - v); } },
  { id: "marge", name: "Marge", make: (v) => (s) => {
      const head = s.order.ceiling - s.order.cost;
      if (head < 4) return null;
      return clampBid(s, Math.max(3, Math.round(head * 0.55)) - (v - 1)); } },
  { id: "taktik", name: "Taktik", make: (v) => (s) => {
      const perOrder = s.capacityLeft / Math.max(1, s.ordersLeft);
      if (perOrder < 0.55 && s.order.size >= 4) return null;
      const margin = perOrder > 1.4 ? 2 : perOrder > 0.9 ? 3 : 5;
      return clampBid(s, margin - (v - 1)); } },
  { id: "zufall", name: "Zufall-fix", make: (v) => (s) => {
      const head = s.order.ceiling - s.order.cost;
      if (head < 1) return null;
      const r = mulberry32(hashString(s.seed + ":zufall:" + s.leg + ":" + s.orderIndex))();
      return clampBid(s, 1 + Math.floor(r * head) - (v - 1)); } },
  { id: "guardian", name: "Guardian", make: (v) => (s) => {
      if (s.order.ceiling - s.order.cost < 6 && s.ordersLeft > 4) return null;
      return clampBid(s, 4 - v); } },
  { id: "sniper", name: "Sniper", make: (v) => (s) => {
      const head = s.order.ceiling - s.order.cost;
      if (s.orderIndex < 20 && head < 8) return null;
      return clampBid(s, (s.orderIndex < 20 ? 3 : 2) - (v - 1)); } },
];
const botById = (id) => BOTS.find((b) => b.id === id) || BOTS[0];

function runLeg(orders, botA, botB, seed, leg, seatOfA) {
  let capA = START_CAPACITY, capB = START_CAPACITY, scoreA = 0, scoreB = 0;
  const entries = [], history = [];
  for (const order of orders) {
    const base = { seed, leg, orderIndex: order.index,
      ordersLeft: ORDERS_PER_LEG - order.index, order, history: history.slice() };
    const bidA = botA.fn({ ...base, capacityLeft: capA, score: scoreA, opponentScore: scoreB });
    const bidB = botB.fn({ ...base, capacityLeft: capB, score: scoreB, opponentScore: scoreA });
    const okA = Number.isInteger(bidA) && bidA > order.cost && bidA <= order.ceiling && capA >= order.size;
    const okB = Number.isInteger(bidB) && bidB > order.cost && bidB <= order.ceiling && capB >= order.size;
    let winner = null, why;
    if (okA && okB) {
      if (bidA < bidB) { winner = "A"; why = "lower valid bid wins"; }
      else if (bidB < bidA) { winner = "B"; why = "lower valid bid wins"; }
      else { winner = seatOfA === 0 ? "A" : "B"; why = "equal bids — fixed seat priority decides"; }
    } else if (okA) { winner = "A"; why = bidB == null ? "opponent passed" : "opponent bid was not valid"; }
    else if (okB) { winner = "B"; why = bidA == null ? "opponent passed" : "opponent bid was not valid"; }
    else why = (bidA == null && bidB == null) ? "both passed" : "no valid bid";
    let profit = 0;
    if (winner === "A") { capA -= order.size; profit = bidA - order.cost; scoreA += profit; }
    if (winner === "B") { capB -= order.size; profit = bidB - order.cost; scoreB += profit; }
    const e = { leg, index: order.index, size: order.size, ceiling: order.ceiling,
      cost: order.cost, bidA: bidA ?? null, bidB: bidB ?? null, validA: okA, validB: okB,
      winner, why, profit, capA, capB, scoreA, scoreB };
    entries.push(e); history.push(e);
  }
  return { entries, scoreA, scoreB, capA, capB };
}
function runDuel(idA, idB, seed, versionA = 1, versionB = 1) {
  const defA = botById(idA), defB = botById(idB);
  const orders = makeOrders(seed);
  const botA = { id: idA, name: defA.name, fn: defA.make(versionA) };
  const botB = { id: idB, name: defB.name, fn: defB.make(versionB) };
  const leg1 = runLeg(orders, botA, botB, seed, 1, 0);
  const leg2 = runLeg(orders, botA, botB, seed, 2, 1);
  const log = []; let runA = 0, runB = 0;
  for (const e of leg1.entries.concat(leg2.entries)) {
    if (e.winner === "A") runA += e.profit;
    if (e.winner === "B") runB += e.profit;
    log.push({ ...e, totalA: runA, totalB: runB });
  }
  const totalA = leg1.scoreA + leg2.scoreA, totalB = leg1.scoreB + leg2.scoreB;
  const duel = { seed, botA: idA, botB: idB, nameA: defA.name, nameB: defB.name,
    versionA, versionB, orders, log,
    leg1: { scoreA: leg1.scoreA, scoreB: leg1.scoreB },
    leg2: { scoreA: leg2.scoreA, scoreB: leg2.scoreB },
    totalA, totalB, winner: totalA > totalB ? "A" : totalB > totalA ? "B" : "draw" };
  duel.hash = logHash(JSON.stringify({ seed, a: idA, b: idB, va: versionA, vb: versionB,
    log: log.map((e) => [e.leg, e.index, e.bidA, e.bidB, e.winner, e.totalA, e.totalB]) }));
  return duel;
}
function runLeague(seed) {
  const table = {};
  for (const b of BOTS) table[b.id] = { id: b.id, name: b.name, w: 0, d: 0, l: 0, pts: 0, score: 0, matches: 0 };
  const matches = [];
  for (let i = 0; i < BOTS.length; i++) for (let j = i + 1; j < BOTS.length; j++) {
    const a = BOTS[i], b = BOTS[j];
    const duel = runDuel(a.id, b.id, seed + "-league-" + a.id + "-" + b.id);
    matches.push(duel);
    const ta = table[a.id], tb = table[b.id];
    ta.matches++; tb.matches++; ta.score += duel.totalA; tb.score += duel.totalB;
    if (duel.winner === "A") { ta.w++; tb.l++; ta.pts += 3; }
    else if (duel.winner === "B") { tb.w++; ta.l++; tb.pts += 3; }
    else { ta.d++; tb.d++; ta.pts++; tb.pts++; }
  }
  const rows = Object.values(table).sort((x, y) =>
    y.pts - x.pts || y.score - x.score || x.name.localeCompare(y.name));
  return { rows, matches };
}
function runCompare(botId, versionX, versionY, seeds) {
  const opponents = BOTS.filter((b) => b.id !== botId).slice(0, 3);
  const perOpponent = [], changed = [];
  let totX = 0, totY = 0, winsX = 0, winsY = 0;
  for (const opp of opponents) {
    let scoreX = 0, scoreY = 0;
    for (const seed of seeds) {
      const dx = runDuel(botId, opp.id, seed, versionX, 1);
      const dy = runDuel(botId, opp.id, seed, versionY, 1);
      scoreX += dx.totalA; scoreY += dy.totalA;
      if (dx.winner === "A") winsX++;
      if (dy.winner === "A") winsY++;
      for (let k = 0; k < dx.log.length; k++) {
        const ex = dx.log[k], ey = dy.log[k];
        if (ex.winner !== ey.winner || ex.profit !== ey.profit) {
          changed.push({ opponent: opp.name, seed, leg: ex.leg, index: ex.index,
            size: ex.size, ceiling: ex.ceiling, bidX: ex.bidA, bidY: ey.bidA,
            bidOppX: ex.bidB, bidOppY: ey.bidB, winnerX: ex.winner, winnerY: ey.winner });
        }
      }
    }
    totX += scoreX; totY += scoreY;
    perOpponent.push({ opponent: opp.name, scoreX, scoreY, diff: scoreY - scoreX });
  }
  return { opponents: opponents.map((o) => o.name), perOpponent, changed,
    totX, totY, diff: totY - totX, winsX, winsY, duels: opponents.length * seeds.length };
}

/* ---------- self-checks: rules + determinism ---------- */
function verify() {
  const checks = [];
  const duel = runDuel("taktik", "sprint", "arena-42");
  const again = runDuel("taktik", "sprint", "arena-42");
  checks.push(["orders per leg = 30", duel.orders.length === 30]);
  checks.push(["order sizes within 1..5", duel.orders.every((o) => o.size >= 1 && o.size <= 5)]);
  checks.push(["ceilings within 8..28", duel.orders.every((o) => o.ceiling >= 8 && o.ceiling <= 28)]);
  checks.push(["log has 60 entries (2 legs)", duel.log.length === 60]);
  checks.push(["capacity never negative", duel.log.every((e) => e.capA >= 0 && e.capB >= 0)]);
  checks.push(["valid bids above cost, at/under ceiling",
    duel.log.every((e) => (!e.validA || (e.bidA > e.cost && e.bidA <= e.ceiling)) &&
                          (!e.validB || (e.bidB > e.cost && e.bidB <= e.ceiling)))]);
  checks.push(["same seed + bots = same hash", duel.hash === again.hash]);
  checks.push(["same seed + bots = identical log",
    JSON.stringify(duel.log) === JSON.stringify(again.log)]);
  const other = runDuel("taktik", "sprint", "arena-43");
  checks.push(["different seed = different hash", other.hash !== duel.hash]);
  const league = runLeague("league-7");
  checks.push(["league covers all 15 pairings", league.matches.length === 15]);
  const cmp = runCompare("taktik", 1, 2, ["cmp-1", "cmp-2", "cmp-3"]);
  checks.push(["compare runs 3 opponents x 3 seeds", cmp.duels === 9]);
  const failed = checks.filter(([, ok]) => !ok);
  if (failed.length) throw new Error("self-check failed: " + failed.map(([n]) => n).join(", "));
  return { duel, league, cmp, checks: checks.map(([name]) => name) };
}

/* ---------- fallback SVG screenshots (used only if PNGs are absent) ---------- */
function esc(s) { return String(s).replace(/[&<>"]/g,
  (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }
function svgScreen(title, lines) {
  const body = lines.map((l, i) =>
    `<text x="48" y="${150 + i * 34}" font-size="21" fill="#eef2ff" font-family="monospace">${esc(l)}</text>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="800">
<rect width="1280" height="800" fill="#0b1020"/>
<text x="48" y="84" font-size="44" font-weight="bold" fill="#ffb454" font-family="sans-serif">${esc(title)}</text>
${body}</svg>\n`;
}
function writeSvgScreenshots(dir, duel, league, cmp) {
  const e = duel.log[17];
  writeFileSync(join(dir, "1-arena.svg"), svgScreen("BotArena — live duel", [
    `Seed ${duel.seed} · Log hash ${duel.hash}`,
    `${duel.nameA} ${e.totalA} : ${e.totalB} ${duel.nameB}`,
    `Leg ${e.leg} order ${e.index + 1}: size ${e.size}, ceiling ${e.ceiling}, cost ${e.cost}`,
    `Bids ${e.bidA ?? "pass"} vs ${e.bidB ?? "pass"} — ${e.why}`,
  ]));
  const r = duel.log[41];
  writeFileSync(join(dir, "2-replay.svg"), svgScreen("BotArena — replay", [
    `Seed ${duel.seed} · Log hash ${duel.hash}`,
    `Leg ${r.leg} order ${r.index + 1}: size ${r.size}, ceiling ${r.ceiling}, cost ${r.cost}`,
    `Bids ${r.bidA ?? "pass"} vs ${r.bidB ?? "pass"} — ${r.why}`,
    `Final ${duel.totalA} : ${duel.totalB}`,
  ]));
  writeFileSync(join(dir, "3-leaderboard.svg"), svgScreen("BotArena — leaderboard",
    league.rows.map((row, i) => `${i + 1}. ${row.name}  W${row.w} D${row.d} L${row.l}  ${row.pts} pts  score ${row.score}`)));
  writeFileSync(join(dir, "4-version-comparison.svg"), svgScreen("BotArena — version comparison", [
    `Taktik v2 vs v1 against ${cmp.opponents.join(", ")}`,
    `Total score ${cmp.totY} vs ${cmp.totX} (difference ${cmp.diff >= 0 ? "+" : ""}${cmp.diff})`,
    `${cmp.changed.length} orders changed outcome`,
  ]));
}

/* ---------- build ---------- */
function main() {
  const requested = process.argv[2] || "/output";
  let out = requested;
  try { mkdirSync(out, { recursive: true }); }
  catch { out = join(here, "output"); mkdirSync(out, { recursive: true }); }

  const { duel, league, cmp, checks } = verify();

  mkdirSync(join(out, "game"), { recursive: true });
  copyFileSync(join(here, "game", "index.html"), join(out, "game", "index.html"));

  const shotOut = join(out, "screenshots");
  mkdirSync(shotOut, { recursive: true });
  const shotSrc = join(here, "screenshots");
  const pngs = existsSync(shotSrc)
    ? readdirSync(shotSrc).filter((f) => f.toLowerCase().endsWith(".png")).sort() : [];
  if (pngs.length >= 3) {
    for (const f of pngs) copyFileSync(join(shotSrc, f), join(shotOut, f));
  } else {
    writeSvgScreenshots(shotOut, duel, league, cmp);
  }

  const dossier = {
    app: "BotArena",
    summary: "Replayable sealed-bid duel arena for autonomous bots: 30 delivery orders, " +
      "played twice with seats swapped, deterministic bots, hash-checked replays.",
    rules: {
      ordersPerLeg: ORDERS_PER_LEG, legs: 2, startCapacity: START_CAPACITY,
      costPerUnit: COST_PER_UNIT, orderSize: "1..5", ceiling: "8..28",
      validBid: "integer, cost < bid <= ceiling, capacity >= size",
      winner: "lowest valid bid; ties go to fixed seat priority",
      profit: "bid - cost; winner spends size capacity",
    },
    bots: BOTS.map((b) => ({ id: b.id, name: b.name })),
    sampleDuel: {
      seed: duel.seed, botA: duel.botA, botB: duel.botB,
      leg1: duel.leg1, leg2: duel.leg2,
      totalA: duel.totalA, totalB: duel.totalB, winner: duel.winner, hash: duel.hash,
    },
    league: { seed: "league-7", table: league.rows,
      matches: league.matches.map((m) => ({ a: m.nameA, b: m.nameB,
        totalA: m.totalA, totalB: m.totalB, winner: m.winner, hash: m.hash })) },
    versionComparison: { bot: "taktik", versionX: 1, versionY: 2,
      seeds: ["cmp-1", "cmp-2", "cmp-3"], opponents: cmp.opponents,
      totX: cmp.totX, totY: cmp.totY, diff: cmp.diff,
      changedOrders: cmp.changed.length },
    screens: ["Arena / live duel", "Replay", "Leaderboard", "Version comparison", "Developer page"],
    determinism: "Same seed and same bots always produce the identical 60-order log and hash.",
    selfChecksPassed: checks,
  };
  writeFileSync(join(out, "dossier.json"), JSON.stringify(dossier, null, 2) + "\n");
  console.log(`BotArena built to ${out} (sample duel hash ${duel.hash}, ${checks.length} self-checks passed)`);
}
main();
