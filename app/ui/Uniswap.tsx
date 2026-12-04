// The same agent on Uniswap v3's ETH/USDC pools (server component; data from generated/uniswap.json).
import ReplayChart from "./ReplayChart";
import { uni, uniChart, uniFacts, uniRanked } from "@/lib/uniswap-view";
import { fmtDate, fmtUsd } from "@/lib/view";

const etherscan = (a: string) => `https://etherscan.io/address/${a}`;
const n = (x: number) => x.toLocaleString("en-US");
const pct = (p: number) => `${Math.round(p * 100)}%`;

export default function Uniswap({ repo }: { repo?: string }) {
  const f = uniFacts();
  const chart = uniChart();
  const ranked = uniRanked();
  const [p05, p30] = uni.pools;
  const g = uni.gas;
  const out = f.moves === 0;
  const need = pct(uni.tuning.confidence);
  const days = `${fmtDate(uni.window.split)} to ${fmtDate(uni.window.end)}`;
  const code = (path: string) => (repo ? `${repo}/blob/main/${path}` : undefined);
  return (
    <>
      <p className="eyebrow">The same agent, on Uniswap v3</p>
      <h2>{out ? `On Uniswap, it stayed out. ${f.lost} of ${f.ranges} ranges lost.` : `On Uniswap: ${fmtUsd(f.total)} over holding.`}</h2>
      <p className="section-lead">
        SaucerSwap V2 is a fork of Uniswap v3, so the agent&apos;s math is Uniswap v3&apos;s own. We pointed it, unchanged, at Ethereum&apos;s two
        ETH/USDC pools: {n(f.swaps)} real swaps from {fmtDate(uni.window.start)} to {fmtDate(uni.window.end)}, read from the pools&apos; Swap events and
        judged on the last 15 days, like the Hedera replay. Its settings were picked on Hedera&apos;s swaps and never tuned on Ethereum. The
        rule: <q>{uni.policy.rule}</q>
      </p>
      {out && (
        <p className="section-lead">
          ETH fell from ${n(Math.round(f.ethStart))} to ${n(Math.round(f.ethEnd))}. For {f.leanedBehind} of the {f.hours} hours, the range it rated
          highest was one that ended behind holding. It was never more than {pct(f.peak.p)} sure (it moves at {need}), so it never entered.
        </p>
      )}
      <div className="stats">
        <div className="stat stat-hero">
          <p className="stat-v">{fmtUsd(f.total)}</p>
          <p className="stat-l">{out ? `over holding, ${days}: it sat out all ${f.hours} hours` : `per $1,000 over holding, ${days}, in ${f.moves} moves`}</p>
        </div>
        <div className="stat">
          <p className="stat-v">{fmtUsd(f.worst.edge)}</p>
          <p className="stat-l">the worst range, {f.worst.label}; {f.lost} of {f.ranges} lost to holding</p>
        </div>
        <div className="stat">
          <p className="stat-v">{pct(f.peak.p)}</p>
          <p className="stat-l">its surest hour, {fmtDate(f.peak.t)} (it moves at {need})</p>
        </div>
        <div className="stat">
          <p className="stat-v">${g.usd.toFixed(2)}</p>
          <p className="stat-l">a move: {n(g.gasPerMove)} gas, measured on the mainnet contracts</p>
        </div>
      </div>
      <ReplayChart t={chart.t} series={chart.series} outSpans={chart.outSpans} />
      <p className="note">
        {out ? "The flat line at zero is the agent: sitting out is the same as holding. " : "Shaded hours: sitting out. "}
        The other two lines are the best and the worst single range in hindsight, each re-centred when the price left it.
      </p>
      <div className="split">
        <div className="card">
          <h3>Every range, {days}</h3>
          <p className="card-sub">Per $1,000 over holding the same tokens. Fees are what LPs keep after Uniswap&apos;s protocol fee.</p>
          <div className="table-scroll">
            <table className="money">
              <thead>
                <tr><th>Range</th><th>Over holding</th><th>Swap fees</th><th>Price moves</th><th>Re-centring</th></tr>
              </thead>
              <tbody>
                {ranked.map((r) => (
                  <tr key={r.id}>
                    <td>{r.label}</td>
                    <td className={r.edge >= 0 ? "pos" : "neg"}>{fmtUsd(r.edge)}</td>
                    <td>{fmtUsd(r.fees)}</td>
                    <td>{fmtUsd(r.priceMoves)}</td>
                    <td>{fmtUsd(-r.cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="card">
          <h3>Read straight from Uniswap</h3>
          <ul className="uni-facts">
            <li>
              <a href={etherscan(p05.address)} target="_blank" rel="noreferrer">ETH/USDC 0.05%</a>: {n(p05.swaps)} swaps. LPs keep {Math.round(p05.lpShare * 100)}% of
              the fee and the protocol takes the rest, read from <code>slot0().feeProtocol</code>.
            </li>
            <li>
              <a href={etherscan(p30.address)} target="_blank" rel="noreferrer">ETH/USDC 0.3%</a>: {n(p30.swaps)} swaps. LPs keep {Math.round(p30.lpShare * 100)}%.
            </li>
            <li>
              A move, done on the mainnet contracts on a local fork: close {n(g.steps.close)} gas, swap {n(g.steps.swap)}, open {n(g.steps.mint)}. At{" "}
              {g.gwei.toFixed(2)} gwei and ETH at ${n(Math.round(g.ethUsd))}, that&apos;s ${g.usd.toFixed(2)}.
            </li>
            <li>
              $1,000 left in ETH/USDC 0.05% from {fmtDate(uni.window.split)} ended at ${f.fixed.w1.toFixed(0)} (±1%) to ${f.fixed.w20.toFixed(0)} (±20%).
              Holding: ${f.hold.toFixed(0)}.
            </li>
            <li>Its last word, {fmtDate(uni.window.end)}: <q>{uni.agent.next.reason}</q></li>
          </ul>
          {repo && (
            <p className="card-sub">
              Code: <a href={code("lib/uniswap.ts")} target="_blank" rel="noreferrer">reading the pools</a>,{" "}
              <a href={code("scripts/uniswap-gas.ts")} target="_blank" rel="noreferrer">measuring a move</a>,{" "}
              <a href={code("FEEDBACK.md")} target="_blank" rel="noreferrer">our feedback</a>.
            </p>
          )}
        </div>
      </div>
    </>
  );
}
