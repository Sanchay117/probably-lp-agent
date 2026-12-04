# Probably

**An LP agent for SaucerSwap V2 on Hedera that says how sure it is.**

Every hour it answers one question: where should $1,000 of liquidity sit this hour? Which pool, how wide a range, or nowhere at all. It learns the answer from every real swap on Hedera mainnet, moves only when it's sure, follows your rule in plain words, places the decision on SaucerSwap V2 testnet, and writes each decision with its transactions to a public Hedera topic.

**Try it:** _live link coming_ (no wallet, no sign-up) · **Video:** _coming_ · **Decision log:** [HCS topic 0.0.11729848](https://hashscan.io/testnet/topic/0.0.11729848) · **The agent's account:** [0.0.11729739](https://hashscan.io/testnet/account/0.0.11729739)

## What it found

Over Nov 19 to Dec 4 2026, fifteen days the agent had never seen:

- **Hedera's busiest pool paid its LPs less than they lost.** In HBAR/USDC, every range lost to simply holding the same tokens: from −$15.71 (±20%) to −$267.39 (±1%) per $1,000, even after up to $233 in swap fees. $1,000 left in a ±1% range from Nov 19 ended at $885. Holding: $935.
- **SAUCE/HBAR paid**, mostly through SaucerSwap's LARI rewards.
- **The agent found that from swaps alone** and made **+$94.45 per $1,000 over holding**: 13 moves, 342 hours in SAUCE/HBAR ±1%, 18 hours sitting out after HBAR jumped more than 3% in an hour. The best single choice in hindsight made +$115.54.
- **It wasn't tuned on those days.** Its caution settings were picked on Nov 7 to 19. All 40 settings tried made between +$71 and +$94 on the unseen window.

Measured by us on Dec 4 2026 from 79,049 mainnet swaps (75,630 HBAR/USDC, 2,933 SAUCE/HBAR, 486 HBARX/HBAR) read from the public mirror node. Every move pays the pool fee on the tokens swapped plus $0.22 in network fees, measured on testnet (below). The swaps are committed in `data/`, so `npx tsx scripts/backtest.ts` gives the same numbers.

## It acts: SaucerSwap V2 on Hedera testnet

The agent has its own testnet account, [0.0.11729739](https://hashscan.io/testnet/account/0.0.11729739). Each hour, after deciding, it makes that account hold the chosen pool and range in the pool's testnet twin (SAUCE/HBAR and HBAR/USDC have one; HBARX/HBAR doesn't, so that choice is held as HBAR), with a 20 HBAR position:

- **Already there and the price still inside the range:** it keeps the position (the same rule the replay uses).
- **Moving:** it closes the old position (`decreaseLiquidity`, `collect`, `burn` in one multicall), turns the WHBAR it gets back into HBAR through SaucerSwap's WhbarHelper, swaps HBAR for the other token if it's short, and mints a new position around the testnet price.
- **Sitting out:** it closes the position and holds HBAR.

Every transaction id goes into that hour's HCS message, and the site links each one on HashScan. The first live hour, Dec 4 14:00 UTC: [message #1](https://hashscan.io/testnet/topic/0.0.11729848/message/1), which opened [position #508](https://hashscan.io/testnet/token/0.0.1310436/508) in [this transaction](https://hashscan.io/testnet/transaction/0.0.11729739-1796395435-868633774).

What a move costs, measured on Dec 4 (Hedera fees are set in dollars, so mainnet pays the same; $0.0487 an HBAR):

| Step | Gas used | Network fee |
|---|---|---|
| Close (decrease, collect, burn) | 247,000 | 0.43 HBAR |
| Unwrap WHBAR (WhbarHelper) | 808,000 | 1.41 HBAR |
| Swap HBAR for the other token | 197,000 | 0.34 HBAR |
| Open (mint, refund) | 756,000 to 796,000 | 1.32 to 1.38 HBAR |
| SaucerSwap's mint fee | | $0.05 |
| **One move** | | **about $0.22** |

Guardrails: the position size is fixed (20 HBAR by default) and it won't open one unless the account keeps 10 HBAR more than that for fees. If three hours in a row fail on testnet, it stops trading and says so in the log until someone looks. Testnet pools have their own prices and few swaps, so the testnet position shows the actions, not the earnings; the earnings are the replay's, on real mainnet swaps.

## How it decides, every hour

1. **Score every range.** Each real swap in HBAR/USDC, SAUCE/HBAR and HBARX/HBAR is played against 15 positions: 3 pools, 5 widths each (±1% to ±20%). A position earns swap fees and LARI rewards and loses what price moves cost, compared with holding the same tokens. A range that the price leaves is re-centred, and pays for it.
2. **Keep a belief.** For each position, a running average of what it earned per hour and how unsure that average is. Older hours fade by 1% an hour, so it notices when a pool stops paying.
3. **Ask how sure.** It draws from those beliefs 4,000 times and counts how often each place comes out best, sitting out included. That count is the percentage it shows.
4. **Check before moving.** It moves only if six checks pass: 6 hours of evidence, at least 70% sure, pays back within 48 hours, 3 hours since the last move, under your daily limit, and a calm market for your rule. Your rule comes first: its pool limits, range limits and price brake override anything the agent believes.
5. **Act, then write it down.** It places the decision on SaucerSwap testnet, then the decision, its probability, the checks, the reason and the transactions go to a Hedera Consensus Service topic minutes into the hour, decided only from swaps up to the top of the hour.

```
Hedera mainnet mirror node ── every SaucerSwap V2 swap ──▶ score 15 positions an hour (lib/replay.ts, lib/lp.ts)
                                                                 │
                                         beliefs, chance of being best (lib/beliefs.ts)
                                                                 │
                                     your rule + six checks ──▶ decision and reason (lib/agent.ts)
                                                                 │
                  SaucerSwap V2 testnet: close, unwrap, swap, mint (lib/saucer.ts)
                                                                 │
                  HCS topic: decision + transaction ids, one message an hour (lib/hcs.ts, scripts/live.ts)
                                                                 │
                                      the site reads the topic from the mirror node (app/)
```

## Your rule, in your words

Type a rule into the site, for example "Only ranges of ±10% or wider" or "Sit out whenever HBAR moves more than 1.5% in an hour". Claude reads it into settings the agent can check (pools, narrowest and widest range, price brake, moves per day, capital) and lists anything it couldn't express. The agent then replays the fifteen days under your rule, so you see what it would have done and why. Without an API key, a plain parser reads the rule instead, and the site says so.

## Why Hedera

- **The whole market is public.** Every SaucerSwap V2 swap event is on the mirror node, so the agent learns from all of them, not a sample, with no indexer of its own.
- **A track record nobody can edit.** Each hourly decision is one message of about 450 bytes on HCS, with a timestamp set by the network. The topic has no admin key.
- **Cheap enough to change its mind.** A full move costs about $0.22 in network fees, so moving when it's sure pays back within hours.

## What it doesn't do

- **Hold or move your money.** The $1,000 is simulated on real mainnet swaps, and the testnet position uses test HBAR. There is no wallet to connect.
- **Trade on mainnet.** That would need your own key and your own decision.
- **Count SAUCE's own price risk.** Scores compare a position with holding the same tokens. If SAUCE falls, holding SAUCE falls too, and that loss isn't in these numbers.
- **Know next epoch's rewards.** LARI weights change every two weeks. The replay uses each epoch's published weights; epoch 80's PRSM rewards aren't counted.
- **Snap ranges to ticks in the replay.** The replay uses exact ±1% bands; a real position rounds out to the pool's 60-tick spacing, so a testnet "±1%" spans about ±1.2% to ±1.5%.

## Run it

```bash
npm install
npm run dev                                   # the site
npx tsx scripts/live.ts --dry-run             # this hour's decision, from live mainnet swaps
npx tsx scripts/backtest.ts                   # re-run the published replay from data/
npx tsx scripts/sweep.ts                      # re-pick the caution settings on Nov 7 to 19
```

To run your own agent on testnet: `npx tsx scripts/new-key.ts` writes a fresh ECDSA key to `.env` and prints its address; fund that address from the [Hedera faucet](https://portal.hedera.com/faucet), which creates the account. Then:

```bash
npx tsx --env-file-if-exists=.env scripts/create-topic.ts       # your own decision log; put HCS_TOPIC_ID in .env
npx tsx --env-file-if-exists=.env scripts/testnet.ts status     # balances, positions, testnet prices
npx tsx --env-file-if-exists=.env scripts/live.ts               # decide, trade on testnet, log to HCS
```

Environment (`.env`): `HEDERA_PRIVATE_KEY` is the only secret the agent needs (its account is looked up from the key). `HCS_TOPIC_ID` defaults to the public topic above. `ANTHROPIC_API_KEY` reads rules with Claude. `TESTNET_POSITION_HBAR` sets the position size (default 20). `.github/workflows/hourly.yml` runs the agent at 7 minutes past every hour with the repository secret `HEDERA_PRIVATE_KEY`.

## Code

| Path | What it does |
|---|---|
| `lib/mirror.ts`, `lib/sync.ts` | Read and cache SaucerSwap V2 swap events from the Hedera mirror node |
| `lib/lp.ts` | Concentrated-liquidity position math: in-range share, fees, value; the measured cost of a move |
| `lib/pool.ts` | The three pools, LARI epochs and weights, SAUCE and HBAR prices from the pools |
| `lib/replay.ts` | Scores every position hour by hour; runs the agent over the hours |
| `lib/beliefs.ts` | Discounted Gaussian beliefs and the 4,000-draw chance of being best |
| `lib/agent.ts` | The decision: the rule's brake, the six checks, the reason in plain words |
| `lib/rule.ts`, `lib/try-rule.ts` | Rule schema, Claude prompt, plain-word parser, replay under a rule |
| `lib/saucer.ts` | SaucerSwap V2 testnet: read positions, open, close, unwrap, and hold a chosen place |
| `lib/hcs.ts`, `lib/hedera.ts` | Decision log format; read from the mirror node, write to HCS |
| `scripts/live.ts` | The hourly agent: decide, act on testnet, log |
| `scripts/testnet.ts` | Check or move the testnet position by hand |
| `app/` | The site (Next.js) |

Not financial advice.
