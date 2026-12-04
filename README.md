# Probably

**An LP agent for SaucerSwap V2 on Hedera that says how sure it is.**

Every hour it answers one question: where should $1,000 of liquidity sit this hour? Which pool, how wide a range, or nowhere at all. It learns the answer from every real swap on Hedera mainnet, moves only when it's sure, follows your rule in plain words, and writes each decision to a public Hedera topic.

**Try it:** _live link coming_ (no wallet, no sign-up) · **Video:** _coming_ · **Decision log:** _HashScan topic link coming_

## What it found

Over Nov 19 to Dec 4 2026, fifteen days the agent had never seen:

- **Hedera's busiest pool paid its LPs less than they lost.** In HBAR/USDC, every range lost to simply holding the same tokens: from −$15.50 (±20%) to −$250.49 (±1%) per $1,000, even after up to $232 in swap fees. $1,000 left in a ±1% range from Nov 19 ended at $885. Holding: $935.
- **SAUCE/HBAR paid**, mostly through SaucerSwap's LARI rewards.
- **The agent found that from swaps alone** and made **+$96.31 per $1,000 over holding**: 13 moves, 342 hours in SAUCE/HBAR ±1%, 18 hours sitting out after HBAR jumped more than 3% in an hour. The best single choice in hindsight made +$116.23.
- **It wasn't tuned on those days.** Its caution settings were picked on Nov 7 to 19. All 40 settings tried made between +$74 and +$96 on the unseen window.

Measured by us on Dec 4 2026 from 79,049 mainnet swaps (75,630 HBAR/USDC, 2,933 SAUCE/HBAR, 486 HBARX/HBAR) read from the public mirror node. The swaps are committed in `data/`, so `npx tsx scripts/backtest.ts` gives the same numbers.

## How it decides, every hour

1. **Score every range.** Each real swap in HBAR/USDC, SAUCE/HBAR and HBARX/HBAR is played against 15 positions: 3 pools, 5 widths each (±1% to ±20%). A position earns swap fees and LARI rewards and loses what price moves cost, compared with holding the same tokens. A range that the price leaves is re-centred, and pays for it.
2. **Keep a belief.** For each position, a running average of what it earned per hour and how unsure that average is. Older hours fade by 1% an hour, so it notices when a pool stops paying.
3. **Ask how sure.** It draws from those beliefs 4,000 times and counts how often each place comes out best, sitting out included. That count is the percentage it shows.
4. **Check before moving.** It moves only if six checks pass: 6 hours of evidence, at least 70% sure, pays back within 48 hours, 3 hours since the last move, under your daily limit, and a calm market for your rule. Your rule comes first: its pool limits, range limits and price brake override anything the agent believes.
5. **Write it down.** The decision, its probability, the checks and the reason go to a Hedera Consensus Service topic minutes into the hour, decided only from swaps up to the top of the hour.

## Your rule, in your words

Type a rule into the site, for example "Only ranges of ±10% or wider" or "Sit out whenever HBAR moves more than 1.5% in an hour". Claude reads it into settings the agent can check (pools, narrowest and widest range, price brake, moves per day, capital) and lists anything it couldn't express. The agent then replays the fifteen days under your rule, so you see what it would have done and why. Without an API key, a plain parser reads the rule instead, and the site says so.

## Why Hedera

- **The whole market is public.** Every SaucerSwap V2 swap event is on the mirror node, so the agent learns from all of them, not a sample, with no indexer of its own.
- **A track record nobody can edit.** Each hourly decision is one message of about 350 bytes on HCS, with a timestamp set by the network. The topic has no admin key.
- **Cheap enough to change its mind.** Low fees make an hourly re-range affordable. The replay charges each move the pool fee on the tokens swapped plus an estimated $0.05.

## What it doesn't do

- **Hold or move your money.** Positions are simulated on real swaps. There is no wallet to connect.
- **Count SAUCE's own price risk.** Scores compare a position with holding the same tokens. If SAUCE falls, holding SAUCE falls too, and that loss isn't in these numbers.
- **Know next epoch's rewards.** LARI weights change every two weeks. The replay uses each epoch's published weights; epoch 80's PRSM rewards aren't counted.
- **Model network fees exactly.** Each move pays the pool fee plus an estimated $0.05.

## Run it

```bash
npm install
npm run dev                                   # the site
npx tsx scripts/live.ts --dry-run             # this hour's decision, from live mainnet swaps
npx tsx scripts/backtest.ts                   # re-run the published replay from data/
npx tsx scripts/sweep.ts                      # re-pick the caution settings on Nov 7 to 19
```

Environment (`.env`): `ANTHROPIC_API_KEY` reads rules with Claude; `HCS_TOPIC_ID` is the decision log the site reads; `HEDERA_ACCOUNT_ID` and `HEDERA_PRIVATE_KEY` (a testnet account) are only for the agent that writes to it. `npx tsx --env-file-if-exists=.env scripts/create-topic.ts` creates the topic. `.github/workflows/hourly.yml` runs the agent every hour.

## Code

| Path | What it does |
|---|---|
| `lib/mirror.ts`, `lib/sync.ts` | Read and cache SaucerSwap V2 swap events from the Hedera mirror node |
| `lib/lp.ts` | Concentrated-liquidity position math: in-range share, fees, value |
| `lib/pool.ts` | The three pools, LARI epochs and weights, SAUCE and HBAR prices from the pools |
| `lib/replay.ts` | Scores every position hour by hour; runs the agent over the hours |
| `lib/beliefs.ts` | Discounted Gaussian beliefs and the 4,000-draw chance of being best |
| `lib/agent.ts` | The decision: the rule's brake, the six checks, the reason in plain words |
| `lib/rule.ts`, `lib/try-rule.ts` | Rule schema, Claude prompt, plain-word parser, replay under a rule |
| `lib/hcs.ts`, `lib/hedera.ts` | Decision log format; read from the mirror node, write to HCS |
| `scripts/live.ts` | The hourly agent |
| `app/` | The site (Next.js) |

Not financial advice.
