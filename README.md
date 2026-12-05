# Probably

**An LP agent for SaucerSwap V2 on Hedera that says how sure it is.**

Every hour it answers one question: where should $1,000 of liquidity sit this hour? Which pool, how wide a range, or nowhere at all. It learns the answer from every real swap on Hedera mainnet, moves only when it's sure, follows your rule in plain words, places the decision on SaucerSwap V2 testnet, and writes each decision with its transactions to a public Hedera topic.

**Try it:** [probably-lp-agent-wheat.vercel.app](https://probably-lp-agent-wheat.vercel.app) (no wallet, no sign-up) · **Video:** [2:37 on YouTube](https://youtu.be/OfvV_XEDbdg) · **Decision log:** [HCS topic 0.0.11729848](https://hashscan.io/testnet/topic/0.0.11729848) · **The agent's account:** [0.0.11729739](https://hashscan.io/testnet/account/0.0.11729739)

## What it found

Over Nov 19 to Dec 4 2026, fifteen days the agent had never seen:

- **Hedera's busiest pool paid its LPs less than they lost.** In HBAR/USDC, every range lost to simply holding the same tokens: from −$15.71 (±20%) to −$267.39 (±1%) per $1,000, even after up to $233 in swap fees. $1,000 left in a ±1% range from Nov 19 ended at $885. Holding: $935.
- **SAUCE/HBAR paid**, mostly through SaucerSwap's LARI rewards.
- **The agent found that from swaps alone** and made **+$94.45 per $1,000 over holding**: 13 moves, 342 hours in SAUCE/HBAR ±1%, 18 hours sitting out after HBAR jumped more than 3% in an hour. The best single choice in hindsight made +$115.54.
- **It wasn't tuned on those days.** Its caution settings were picked on Nov 7 to 19. All 40 settings tried made between +$71 and +$94 on the unseen window.
- **On Uniswap v3 it stayed out.** Pointed unchanged at Ethereum's ETH/USDC pools for the same days, it was never more than 40% sure, so it never entered. 8 of the 10 ranges lost to holding there. [Details below.](#the-same-agent-on-uniswap-v3)

Measured by us on Dec 4 2026 from 79,049 mainnet swaps (75,630 HBAR/USDC, 2,933 SAUCE/HBAR, 486 HBARX/HBAR) read from the public mirror node. Every move pays the pool fee on the tokens swapped plus $0.22 in network fees, measured on testnet (below). The swaps are committed in `data/`, so `npx tsx scripts/backtest.ts` gives the same numbers.

## It acts: SaucerSwap V2 on Hedera testnet

The agent has its own testnet account, [0.0.11729739](https://hashscan.io/testnet/account/0.0.11729739). Each hour, after deciding, it makes that account hold the chosen pool and range in the pool's testnet twin (SAUCE/HBAR and HBAR/USDC have one; HBARX/HBAR doesn't, so that choice is held as HBAR), with a 20 HBAR position:

- **Already there and the price still inside the range:** it keeps the position (the same rule the replay uses).
- **Moving:** it closes the old position (`decreaseLiquidity`, `collect`, `burn` in one multicall), turns the WHBAR it gets back into HBAR through SaucerSwap's WhbarHelper, swaps HBAR for the other token if it's short, and mints a new position around the testnet price.
- **Sitting out:** it closes the position and holds HBAR.

Every transaction id goes into that hour's HCS message, and the site links each one on HashScan. The first live hour, Dec 4 14:00 UTC: [message #1](https://hashscan.io/testnet/transaction/1796395448.103237726/message), which opened [position #508](https://hashscan.io/testnet/token/0.0.1310436/508) in [this transaction](https://hashscan.io/testnet/transaction/0.0.11729739-1796395435-868633774). At 17:00 UTC the testnet price had left that range, so it closed #508 and minted [position #514](https://hashscan.io/testnet/token/0.0.1310436/514) on its own ([message #4](https://hashscan.io/testnet/transaction/1796404346.166963699/message)).

It has an on-chain identity too: agent #317 in the ERC-8004 Identity Registry on Hedera testnet (`0x8004A818BFB912233c491871b3d84c89A494BD9e`), registered by and owned by its own account ([transaction](https://hashscan.io/testnet/transaction/0.0.11729739-1796446331-532891420)). Its registration file is [`public/agent-registration.json`](public/agent-registration.json), and its on-chain metadata names its Hedera account and its decision topic.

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
4. **Check before moving.** It moves only if six checks pass: 6 hours of evidence, at least 70% sure, pays back within 48 hours, 3 hours since the last move, under your daily limit, and a calm market for your rule. Your rule comes first: its pool limits, range limits and price brake override anything the agent believes, and a rule that says to always stay in a pool takes away its choice to sit out ("Always keep it in HBAR/USDC ±1%, whatever happens" would have lost $268.36 per $1,000 against holding).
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

Type a rule into the site, for example "Only ranges of ±10% or wider" or "Sit out whenever HBAR moves more than 1.5% in an hour". Claude reads it into settings the agent can check (pools, narrowest and widest range, price brake, moves per day, capital, always stay in) and lists anything it couldn't express. The agent then replays the fifteen days under your rule, so you see what it would have done and why. Without an API key, a plain parser reads the rule instead, and the site says so.

## The fleet, on ENS

Six agents run side by side, each the same learner under a different rule, and each one is a subname of `probably.eth` on Sepolia (ENSv2). Its ENS records are its identity and its track record:

| Record | On | Holds |
|---|---|---|
| `agent-context` (ENSIP-26) | each agent | its rule and settings, its generation and parent, as JSON |
| `agent-endpoint[web]`, `agent-endpoint[mcp]` (ENSIP-26) | the parent and each agent | the site, and the [MCP endpoint](#ask-it-over-mcp) other agents can query |
| `probably.record` | each agent | this week's result over holding, moves, rank and where it sits now, rewritten every hour |
| `probably.hedera-account`, `probably.hcs-topic` | `default`, the agent that trades | where it trades and logs on Hedera |
| `probably.fleet`, `probably.generation`, `probably.history` | the parent | the roster, and what evolution did |

**Evolution, every 6 hours.** The agent scores every rule on the last week of live swaps, unregisters the weakest (never `default`, which trades on Hedera) and registers a variant of the strongest with one setting changed, preferring one that would have traded differently. It also clears the pruned agent's records: an unregistered subname falls back to the parent's resolver and would otherwise keep resolving.

**Delegated rights, not the owner's key.** The owner registers `probably.eth`, deploys the name's own registry and resolver through ENSv2's VerifiableFactory, and grants the agent's key exactly two things through ENSv2's role-based access control: `ROLE_REGISTRAR | ROLE_UNREGISTER` on the fleet's registry, and setter rights for 8 text keys on the resolver ([`scripts/ens-setup.ts:86`](scripts/ens-setup.ts#L86)). With those, the agent adds and removes agents and writes their records. It can't transfer the name, change a resolver or touch an address, and every name stays the owner's. Without the role, the agent's `register` reverts with `EACUnauthorizedAccountRoles`; we checked.

**Nothing hard-coded.** The site and the MCP endpoint start from the parent name alone and read the rest through the Universal Resolver ([`lib/fleet-read.ts`](lib/fleet-read.ts)).

Live on Sepolia since Dec 5, 04:56 UTC: [probably.eth](https://sepolia.app.ens.domains/probably.eth), its [fleet registry](https://sepolia.etherscan.io/address/0x7067fbe2B3E5196047b3cA557DD773741c7d6316) and [resolver](https://sepolia.etherscan.io/address/0xd2F3cFC348F9F8449177A7256e967cC3dB192649). The owner registered generation 1 (for example [twice.probably.eth](https://sepolia.app.ens.domains/twice.probably.eth)), and the agent's own key wrote the first [track records](https://sepolia.etherscan.io/tx/0xc3581456555016775eb5a99b007b8066e68c7487425c1e7ef17fbc8fdb7377e0). Before going live, the whole flow (setup, seed, hourly track records, two evolutions signed by the agent's key, endpoint records) passed on a local fork of Sepolia.

## The same agent on Uniswap v3

SaucerSwap V2 is a fork of Uniswap v3: the same `Swap` event, the same square-root price and liquidity math. So we ran the agent unchanged on Ethereum's two ETH/USDC pools for the same 30 days, Nov 4 to Dec 4 2026, judged on the same last 15:

- **214,492 real swaps**, read straight from the pools' `Swap` events (194,373 in the 0.05% pool, 20,119 in the 0.3%) and decoded by the same function that decodes SaucerSwap's.
- **It stayed out.** It was never more than 40% sure that any range was best (it moves at 70%), so it never entered and ended level with holding. For 260 of the 360 hours, the range it rated highest was one that ended behind holding.
- **8 of the 10 ranges lost to holding**, from −$4.18 (0.05% ±20%) to −$150.07 (0.3% ±1%) per $1,000. Only the wide 0.3% ranges won: +$5.54 (±10%) and +$4.81 (±20%). ETH fell from $1,802 to $1,544.
- **A move costs $0.26**, measured by doing one on the mainnet contracts on a local fork: close 222,020 gas, swap 116,274, open 414,607, at 0.22 gwei and ETH at $1,558.
- **Its settings were never tuned on Ethereum.** They're the ones picked on Hedera's Nov 7 to 19 swaps.

| Contract (Ethereum mainnet) | Address | Used for |
|---|---|---|
| ETH/USDC 0.05% pool | [`0x88e6A0c2dDD26FEEb64F039a2c41296FcB3f5640`](https://etherscan.io/address/0x88e6A0c2dDD26FEEb64F039a2c41296FcB3f5640) | `Swap` events; `slot0().feeProtocol`, so LPs keep 3/4 of the fee |
| ETH/USDC 0.3% pool | [`0x8ad599c3A0ff1De082011EFDDc58f1908eb6e6D8`](https://etherscan.io/address/0x8ad599c3A0ff1De082011EFDDc58f1908eb6e6D8) | `Swap` events; `slot0().feeProtocol`, so LPs keep 5/6 |
| UniswapV3Factory | [`0x1F98431c8aD98523631AE4a59f267346ea31F984`](https://etherscan.io/address/0x1F98431c8aD98523631AE4a59f267346ea31F984) | `getPool`, to confirm both pools |
| NonfungiblePositionManager | [`0xC36442b4a4522E871399CD717aBDD847Ab11FE88`](https://etherscan.io/address/0xC36442b4a4522E871399CD717aBDD847Ab11FE88) | `mint`, and `decreaseLiquidity`, `collect` and `burn` in one multicall (the measured move) |
| SwapRouter02 | [`0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45`](https://etherscan.io/address/0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45) | `exactInputSingle` (the measured move) |

Where it is in the code:

- [`lib/uniswap.ts:79`](lib/uniswap.ts#L79) `fetchUniSwaps`: `Swap` and `SetFeeProtocol` logs in 2,000-block chunks from keyless RPCs.
- [`lib/mirror.ts:34`](lib/mirror.ts#L34) `decodeSwap`: one decoder for both chains' `Swap` events.
- [`lib/lp.ts:177`](lib/lp.ts#L177): a position's share of each swap's fee, after the protocol's cut.
- [`lib/uniswap.ts:130`](lib/uniswap.ts#L130) `scoreUniswap`: every range, hour by hour, against holding.
- [`scripts/uniswap-gas.ts:39`](scripts/uniswap-gas.ts#L39) `move`: the measured move on a mainnet fork.
- [`scripts/uniswap.ts`](scripts/uniswap.ts): `fetch` and `replay`, writing `generated/uniswap.json`, which the site reads.

What we'd tell the Uniswap team: [FEEDBACK.md](FEEDBACK.md).

## Ask it over MCP

`/api/mcp` is a read-only MCP server (Streamable HTTP, JSON responses) with three tools, and each agent's `agent-endpoint[mcp]` record points to it:

- `where_now`: this hour's decision from the HCS log, how sure it is, why, and its testnet transactions.
- `try_rule`: replay a plain-language rule on the fifteen days.
- `fleet`: every agent as ENS has it, ranked, with what evolution did.

To add it to Claude Code: `claude mcp add --transport http probably <site>/api/mcp`.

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
npx tsx --env-file-if-exists=.env scripts/identity.ts           # dry run of its ERC-8004 identity on Hedera testnet
npx tsx --env-file-if-exists=.env scripts/identity.ts register  # register it in the Identity Registry (0x8004A818…BD9e)
```

The fleet on ENS (Sepolia). The owner's key runs the first two once; after that the agent's own key, `HEDERA_PRIVATE_KEY` reused on Sepolia, runs the fleet:

```bash
npx tsx --env-file-if-exists=.env scripts/ens-setup.ts          # owner: register the name, deploy its registry and resolver, delegate to the agent
npx tsx --env-file-if-exists=.env scripts/fleet.ts seed         # owner: plant generation 1
npx tsx --env-file-if-exists=.env scripts/fleet.ts evolve       # agent: prune the weakest, spawn a variant (every 6 hours)
npx tsx --env-file-if-exists=.env scripts/fleet.ts endpoints    # after deploying, with SITE_URL set: the endpoint records
npx tsx scripts/ens-read.ts                                     # read it all back through the Universal Resolver
```

Uniswap v3 (keyless public RPCs; the gas script needs `anvil --fork-url <mainnet RPC> --port 8547`):

```bash
npx tsx scripts/uniswap.ts fetch      # 30 days of ETH/USDC swaps from both pools
npx tsx scripts/uniswap.ts replay     # the agent on them; writes generated/uniswap.json
npx tsx scripts/uniswap-gas.ts        # measure one move on the mainnet contracts
```

Environment (`.env`): `HEDERA_PRIVATE_KEY` is the only secret the agent needs (its account is looked up from the key). `HCS_TOPIC_ID` defaults to the public topic above. `ANTHROPIC_API_KEY` reads rules with Claude. `TESTNET_POSITION_HBAR` sets the position size (default 20). `SEPOLIA_PRIVATE_KEY` is the ENS name's owner, used only for setup and seeding. `SITE_URL` is the deployed site, for the endpoint records. `ENS_PARENT` (default `probably.eth`), `SEPOLIA_RPC_URL`, `ETH_RPC_URL` and `ETH_LOGS_RPC_URL` override the defaults. `.github/workflows/hourly.yml` runs the agent every hour with the repository secret `HEDERA_PRIVATE_KEY`, then the fleet: track records every hour, evolution at 00, 06, 12 and 18 UTC. GitHub drops many scheduled runs (an hourly schedule fired twice in nine hours), so the workflow is triggered every 5 minutes and each run first checks, in seconds, whether the hour still needs deciding (`scripts/hour-due.mjs`). `scripts/run-hourly.ts` is a backup from a laptop: at 42 minutes past it decides any hour the workflow hasn't logged yet, and the workflow leaves minutes 40 to 55 to it (`QUIET_MINUTES`), so an hour is never logged twice.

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
| `lib/ens.ts`, `scripts/ens-setup.ts` | ENSv2 on Sepolia: register the name, deploy its registry and resolver, delegate roles to the agent |
| `lib/fleet.ts`, `scripts/fleet.ts` | The fleet: fitness, variants, seed, evolve, track records, endpoint records |
| `lib/fleet-read.ts`, `scripts/ens-read.ts` | Read the fleet back through the Universal Resolver |
| `app/api/mcp/route.ts` | The MCP endpoint |
| `lib/uniswap.ts`, `scripts/uniswap.ts`, `scripts/uniswap-gas.ts` | Uniswap v3: read swaps, score every range, replay the agent, measure a move |
| `app/` | The site (Next.js) |

Not financial advice.
