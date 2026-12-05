import Range from "./ui/Range";
import RuleBox from "./ui/RuleBox";
import Fleet from "./ui/Fleet";
import Uniswap from "./ui/Uniswap";
import ReplayChart from "./ui/ReplayChart";
import { Now, SureBars, DecisionLog } from "./ui/Live";
import { InView } from "./ui/Motion";
import examplesJson from "@/generated/examples.json";
import identityJson from "@/generated/identity.json";
import type { RuleResult } from "@/lib/try-rule";
import { file, chartData, facts, breakdown, replayNow, replayLog, fmtUsd } from "@/lib/view";
import { AGENT_ACCOUNT, DEFAULT_TOPIC, hashscanAccount, hashscanTopic, hashscanTx } from "@/lib/hcs";

const examples = examplesJson as unknown as Record<string, RuleResult>;
// Its ERC-8004 entry on Hedera testnet, once scripts/identity.ts has registered it (agentId null until then).
const identity = identityJson as { agentId: number | null; registry?: string; txs?: string[] };
const REPO = process.env.NEXT_PUBLIC_REPO_URL || "https://github.com/Sanchay117/probably-lp-agent";
const VIDEO = "https://youtu.be/OfvV_XEDbdg";

export default function Page() {
  const f = facts();
  const chart = chartData();
  const labels = Object.fromEntries(file.arms.map((a) => [a.id, a.label]));
  const now = replayNow();
  const agent = chart.series[0];
  const base = chart.t.map((t, i) => ({ t, cum: agent.values[i] })).filter((_, i) => i % 6 === 0 || i === chart.t.length - 1);
  const outSpans: [number, number][] = [];
  for (const r of file.agent.rows) {
    if (r.arm !== "out") continue;
    const last = outSpans[outSpans.length - 1];
    if (last && last[1] === r.t) last[1] = r.t + 3600;
    else outSpans.push([r.t, r.t + 3600]);
  }
  const rows = breakdown();
  const n = (x: number) => x.toLocaleString("en-US");

  return (
    <main>
      <header className="top">
        <a href="#" className="wordmark">Probably</a>
        <nav>
          <a href="#replay">Replay</a>
          <a href="#log">Log</a>
          <a href="#how">How it decides</a>
          <a href="#fleet">Fleet</a>
          <a href="#uniswap">Uniswap</a>
          <a href={VIDEO} target="_blank" rel="noreferrer">Video</a>
          {REPO && <a href={REPO} target="_blank" rel="noreferrer">Code</a>}
        </nav>
      </header>

      <section className="hero">
        <p className="eyebrow rise" style={{ ["--d" as string]: 0 }}>An LP agent for SaucerSwap V2 on Hedera</p>
        <div className="rise" style={{ ["--d" as string]: 1 }}>
          <Now initial={now} labels={labels} />
        </div>
        <p className="lead rise" style={{ ["--d" as string]: 2 }}>
          It reads every swap in three SaucerSwap pools, learns which pool and range pays more than just holding the tokens, and moves only when
          it&apos;s sure. You set the rule.
        </p>
        <div className="stage rise" style={{ ["--d" as string]: 3 }}>
          <RuleBox examples={examples} base={base} />
        </div>
        <div className="rise" style={{ ["--d" as string]: 4 }}>
          <Range initial={now} labels={labels} />
        </div>
      </section>

      <section className="band" id="replay">
        <div className="wrap">
          <p className="eyebrow">Replay on {n(f.swaps)} real mainnet swaps</p>
          <h2>Fifteen days it had never seen.</h2>
          <p className="section-lead">
            Its caution settings were picked on Nov 7 to 19. Then it ran on Nov 19 to Dec 4, deciding each hour with only what it knew at the top of
            that hour, under the default rule: <q>{file.policy.rule}</q>
          </p>
          <div className="stats">
            <div className="stat stat-hero"><p className="stat-v">{fmtUsd(f.total)}</p><p className="stat-l">per $1,000 over holding the same tokens</p></div>
            <div className="stat"><p className="stat-v">{f.moves}</p><p className="stat-l">moves in {f.hours} hours</p></div>
            <div className="stat"><p className="stat-v">{f.hoursSauce1} h</p><p className="stat-l">in SAUCE/HBAR ±1%; {f.hoursOut} h sitting out after HBAR jumped more than 3%</p></div>
            <div className="stat"><p className="stat-v">{fmtUsd(f.sweep.testMin, 0)} to {fmtUsd(f.sweep.testMax, 0)}</p><p className="stat-l">across all {f.sweep.settings} caution settings we tried</p></div>
          </div>
          <ReplayChart t={chart.t} series={chart.series} outSpans={outSpans} />
          <p className="note">
            The best single choice in hindsight, SAUCE/HBAR ±1% the whole time, made {fmtUsd(f.best.total)}. Nobody knew that on Nov 19. The agent
            found it from swaps alone, paid to move in, and stepped out each time the rule&apos;s 3% brake tripped. Shaded hours: sitting out.
          </p>
          <p className="note">
            Why the picked setting lands on the top number: {f.sweepTies.atMax} of the {f.sweep.settings} settings make the same moves on these
            days, so they make the same {fmtUsd(f.sweep.testMax)}.{" "}
            {f.sweepTies.tiedTrainAtMax
              ? `The ${f.sweepTies.tiedTrain} that tied for best on Nov 7 to 19 were all among them.`
              : `${f.sweepTies.tiedTrain} settings tied for best on Nov 7 to 19.`}{" "}
            The worst of the {f.sweep.settings} made {fmtUsd(f.sweep.testMin)}.
          </p>

          <div className="split">
            <div className="card">
              <h3>Where the money came from</h3>
              <p className="card-sub">Per $1,000, Nov 19 to Dec 4. Each range re-centred when the price left it.</p>
              <div className="table-scroll">
                <table className="money">
                  <thead>
                    <tr><th>Range</th><th>Over holding</th><th>Swap fees</th><th>LARI rewards</th><th>Price moves</th><th>Re-centring</th></tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.id}>
                        <td>{r.label}</td>
                        <td data-label="Over holding" className={r.edge >= 0 ? "pos" : "neg"}>{fmtUsd(r.edge)}</td>
                        <td data-label="Swap fees">{fmtUsd(r.fees)}</td>
                        <td data-label="LARI rewards">{fmtUsd(r.rewards)}</td>
                        <td data-label="Price moves">{fmtUsd(r.priceMoves)}</td>
                        <td data-label="Re-centring">{fmtUsd(-r.cost)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="card-foot">
                LARI is SaucerSwap&apos;s reward program: SAUCE and HBAR paid to liquidity that&apos;s in range, split between pools by published weights.
              </p>
            </div>
            <div className="card card-warn">
              <h3>Hedera&apos;s busiest pool paid its LPs less than they lost.</h3>
              <p>
                $1,000 put into HBAR/USDC on Nov 19 and left alone ended at <strong>${f.setAndForget.w1.toFixed(0)}</strong> in a ±1% range and{" "}
                <strong>${f.setAndForget.w20.toFixed(0)}</strong> in a ±20% range. Holding the same tokens: <strong>${f.hold.toFixed(0)}</strong>.
              </p>
              <p>
                Every HBAR/USDC range lost to holding, from {fmtUsd(f.usdcRange.best)} to {fmtUsd(f.usdcRange.worst)} per $1,000, even after up to $
                {f.usdcMaxFees.toFixed(0)} in fees. HBAR fell about 30% over the month, and price moves cost more than the fees paid.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="wrap" id="log">
        <p className="eyebrow">Decision log on Hedera Consensus Service</p>
        <h2>Every hour, on the record.</h2>
        <p className="section-lead">
          At the top of each hour the agent decides from the swaps so far, places that decision on SaucerSwap testnet, then writes what it did
          and why, with links to the transactions, to a public Hedera topic while that hour is still running. The network sets the timestamp, so the track record can&apos;t be edited or cherry-picked later.
        </p>
        <div className="log-grid">
          <SureBars initial={now} labels={labels} />
          <DecisionLog replay={replayLog()} labels={labels} />
        </div>
      </section>

      <section className="band" id="how">
        <div className="wrap">
          <p className="eyebrow">How it decides</p>
          <h2>Five steps, every hour.</h2>
          {/* The five steps light up in order once, the way they run every hour. */}
          <InView as="ol" className="steps" amount={0.35}>
            <li style={{ ["--i" as string]: 0 }}>
              <h3>Score every range</h3>
              <p>Each real swap in HBAR/USDC, SAUCE/HBAR and HBARX/HBAR is played against 15 positions: 3 pools, 5 widths each. A position earns swap fees and LARI rewards and loses what price moves cost, compared with holding the same tokens.</p>
            </li>
            <li style={{ ["--i" as string]: 1 }}>
              <h3>Keep a belief</h3>
              <p>For each of the 15, a running average of what it earned per hour and how unsure that average is. Older hours fade by 1% an hour, so it notices when a pool stops paying.</p>
            </li>
            <li style={{ ["--i" as string]: 2 }}>
              <h3>Ask how sure</h3>
              <p>
                It draws from those beliefs 4,000 times and counts how often each place comes out best, sitting out included. That count is the
                percentage it shows you. It&apos;s about the average hour, not every hour: in the replay, single hours in SAUCE/HBAR ±1% ran from{" "}
                {fmtUsd(f.hourly.min)} to {fmtUsd(f.hourly.max)} per $1,000, and {f.hourly.below} of its {f.hourly.hours} hours there lost to holding.
              </p>
            </li>
            <li style={{ ["--i" as string]: 3 }}>
              <h3>Check before moving</h3>
              <p>It moves only if six checks pass: {file.tuning.minHours} hours of evidence, at least {Math.round(file.tuning.confidence * 100)}% sure, pays back within {file.tuning.horizonH} hours, {file.tuning.cooldownH} hours since the last move, under your daily limit, and a calm enough market for your rule.</p>
            </li>
            <li style={{ ["--i" as string]: 4 }}>
              <h3>Act, then write it down</h3>
              <p>Its testnet account holds the chosen pool and range on SaucerSwap V2 with a 20 HBAR position, closing and minting real positions when it moves. Then the decision, its probability, the checks, the reason and the transactions go to a Hedera topic minutes into the hour. When your rule forces a move, the reason quotes your rule.</p>
            </li>
          </InView>
        </div>
      </section>

      <section className="wrap" id="honest">
        <div>
        <p className="eyebrow">What it does, and what it doesn&apos;t</p>
        <h2>The honest version.</h2>
        <div className="dd card">
          <div>
            <h3 className="dd-h dd-yes">Does</h3>
            <ul>
              <li><strong>Learns from every real swap.</strong> {n(file.pools[0].swaps)} HBAR/USDC, {n(file.pools[1].swaps)} SAUCE/HBAR and {n(file.pools[2].swaps)} HBARX/HBAR swaps from Hedera mainnet, read from the public mirror node.</li>
              <li><strong>Says how sure it is.</strong> Every decision carries a probability and the checks it passed or failed.</li>
              <li><strong>Puts your rule first.</strong> Pool limits, range limits, the price-move brake and &quot;always stay in&quot; override anything it believes.</li>
              <li><strong>Acts on testnet, every hour.</strong> Its own account, <a href={hashscanAccount(AGENT_ACCOUNT)} target="_blank" rel="noreferrer">{AGENT_ACCOUNT}</a>, holds the chosen pool and range on SaucerSwap V2 testnet, and each move closes and mints real V2 positions.</li>
              <li><strong>Logs before it knows.</strong> Each decision reaches Hedera while its hour is still running, so the record can&apos;t be picked afterwards.</li>
              {identity.agentId !== null && identity.registry && (
                <li>
                  <strong>Has an on-chain identity.</strong> It is{" "}
                  <a href={identity.txs?.[0] ? hashscanTx(identity.txs[0]) : `https://hashscan.io/testnet/contract/${identity.registry}`} target="_blank" rel="noreferrer">
                    agent #{identity.agentId}
                  </a>{" "}
                  in the ERC-8004 identity registry on Hedera testnet, owned by its own account, with its{" "}
                  <a href="/agent-registration.json">registration file</a> and its decision log in its records.
                </li>
              )}
              <li><strong>Pays measured fees.</strong> Each move in the replay pays the pool fee on the tokens swapped plus ${file.costs.gasPerMoveUsd.toFixed(2)} in network fees, measured on testnet: close, unwrap, swap and open, with SaucerSwap&apos;s $0.05 mint fee.</li>
            </ul>
          </div>
          <div>
            <h3 className="dd-h dd-no">Doesn&apos;t</h3>
            <ul>
              <li><strong>Hold or move your money.</strong> The $1,000 is simulated on real mainnet swaps, and the testnet position uses test HBAR. There is no wallet to connect.</li>
              <li><strong>Trade on mainnet.</strong> That would need your own key and your own decision. Testnet pools have their own prices and few swaps, so the testnet position shows the actions, not the earnings.</li>
              <li><strong>Count SAUCE&apos;s own price risk.</strong> Scores compare a position with holding the same tokens. If SAUCE falls, holding SAUCE falls too, and that loss isn&apos;t in these numbers.</li>
              <li><strong>Know next epoch&apos;s rewards.</strong> LARI weights change every two weeks. The replay uses each epoch&apos;s published weights; epoch 80&apos;s PRSM rewards aren&apos;t counted.</li>
            </ul>
          </div>
        </div>
        </div>
      </section>

      {/* The other two tracks come after the Hedera story. The fleet renders only once it's on ENS. */}
      <Fleet labels={labels} />

      <section className="wrap" id="uniswap">
        <Uniswap repo={REPO} />
      </section>

      <footer className="foot">
        <div className="wrap foot-grid">
          <div>
            <p className="wordmark">Probably</p>
            <p className="foot-note">Not financial advice. Every number here is computed from public Hedera data and can be re-run from the code.</p>
          </div>
          <div>
            <p className="k">Sources</p>
            <ul>
              <li><a href="https://mainnet-public.mirrornode.hedera.com/api/v1/contracts/0.0.3964804/results/logs?limit=5" target="_blank" rel="noreferrer">Hedera mirror node: swap events</a></li>
              <li><a href="https://api.saucerswap.finance/v2/rewards" target="_blank" rel="noreferrer">SaucerSwap API: LARI budgets and weights</a></li>
              <li><a href={hashscanAccount(AGENT_ACCOUNT)} target="_blank" rel="noreferrer">The agent&apos;s testnet account</a> and <a href={hashscanTopic(DEFAULT_TOPIC)} target="_blank" rel="noreferrer">its decision log</a> on HashScan</li>
              <li>Rules read by Claude (Anthropic) into checked settings</li>
              <li><a href={VIDEO} target="_blank" rel="noreferrer">The 2:37 video</a></li>
              {REPO && <li><a href={REPO} target="_blank" rel="noreferrer">Code</a></li>}
            </ul>
          </div>
          <div>
            <p className="k">Data</p>
            <p className="foot-note">
              Swaps {new Date(file.window.start * 1000).toISOString().slice(0, 10)} to {new Date(file.window.end * 1000).toISOString().slice(0, 10)}. Pools{" "}
              {file.pools.map((p) => `${p.name} ${p.contractId}`).join(", ")}.
            </p>
          </div>
        </div>
      </footer>
    </main>
  );
}
