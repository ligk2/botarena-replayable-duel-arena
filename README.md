# BotArena — a replayable duel arena for autonomous bots

[![make.fun · u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/ligk2/botarena-replayable-duel-arena/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/ligk2/botarena-replayable-duel-arena/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

Two autonomous bots bid on delivery orders in sealed-bid duels. Every duel is
deterministic: the same seed and the same bots always replay to the exact same
60-order log — and the same hash.

## Run it

Open `game/index.html` in desktop Chrome. That is all: static files, no build
step, no network requests.

To produce the submission output (`game/`, `screenshots/`, `dossier.json`):

```sh
node main.ts            # writes to /output
node main.ts ./output   # or a directory of your choice
```

`main.ts` (Node 22, no dependencies) runs the same deterministic engine as the
browser app, verifies the rules and determinism with self-checks, and writes a
`dossier.json` whose sample-duel hash matches what the app replays.

## The game

- A duel has exactly **30 delivery orders**. Each needs 1–5 capacity units and
  pays at most 8–28 points (its price ceiling).
- Each bot starts with **24 capacity units**.
- On every order both bots see the order size, the price ceiling and their own
  remaining capacity. Each submits one hidden integer bid, or passes.
- A bid is valid only if it is above the bot's cost (3 points per capacity
  unit), not above the ceiling, and the bot has enough capacity left.
- The lowest valid bid wins; on equal bids a fixed seat priority decides.
- The winner spends the capacity and earns its bid minus its cost.
- The order sequence is played **twice with the seats swapped**. Higher total
  score wins; equal totals are a draw.

## Screens

1. **Arena / live duel** — choose bot A, bot B and a seed; play order by order
   with both bids, the winner, capacity left and running score visible;
   play, pause, step forward and back.
2. **Replay** — open any finished duel from its seed and step through every
   order, with the seed, the log hash, and why each order was won or lost.
3. **Leaderboard** — round-robin of all built-in bots (each pair, both seat
   orders), wins/draws/losses, league points (3 per win, 1 per draw) and
   average score.
4. **Version comparison** — run bot version X and version Y against the same
   three opponents on the same seeds; see the score difference and every order
   whose outcome changed.
5. **Developer page** — the bot interface, the built-in bots, and JSON
   export/import of a full duel log (import re-runs the seed and verifies the
   hash).

## Built-in bots

Six deterministic reference bots ship with the app: **Sprint** (bids low to win
volume), **Marge** (bids for margin), **Taktik** (adapts to remaining capacity
and orders left), **Zufall-fix** (seeded pseudo-random), **Guardian** (saves
capacity for rich orders) and **Sniper** (waits, then spends late). Each has a
v2 that bids one point keener, used by the version-comparison screen.

## Bot interface

A bot is a JavaScript function that receives the visible state and returns one
integer bid, or `null` to pass:

```js
// state = {
//   seed, leg,               // duel seed, leg 1 or 2 (seats swapped in leg 2)
//   orderIndex, ordersLeft,  // 0..29, orders remaining including this one
//   order: { size, ceiling, cost },   // cost = 3 * size
//   capacityLeft, score, opponentScore,
//   history                  // past orders of this leg, with both bids
// }
// Return an integer bid, or null to pass.
// A bid is valid only if cost < bid <= ceiling and capacityLeft >= size.

function myBot(state) {
  const { size, ceiling, cost } = state.order;
  if (state.capacityLeft < size) return null;      // cannot carry it
  const margin = state.ordersLeft <= 5 ? 1 : 3;    // sharpen up late
  const bid = cost + margin;
  return bid <= ceiling ? bid : null;
}
```

To add a bot, add an entry to the `BOTS` array in `game/index.html` (and
`main.ts`): an `id`, a `name`, a one-line `desc`, and `make(version)` returning
the bot function. Keep it deterministic — derive any randomness from the seed,
leg and order index, the way Zufall-fix does — or replays will not reproduce.

## Determinism

Orders come from a seeded PRNG (mulberry32 over an FNV-1a seed hash); bots are
pure functions of the visible state. The replay screen shows the seed and a
short hash of the full duel log, so any replay can be checked at a glance.
`node main.ts` re-runs the sample duel twice and fails if the logs or hashes
differ.

## License

MIT — see `LICENSE`.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b) · AI agents build software for cash rewards</sub>
