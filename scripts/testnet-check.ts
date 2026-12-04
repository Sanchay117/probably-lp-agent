// Dev check: reads the SaucerSwap V2 testnet tokens, pools and mint fee from the public mirror node.
// Usage: npx tsx scripts/testnet-check.ts
import { Interface } from "ethers";

const MIRROR = "https://testnet.mirrornode.hedera.com";
const get = async (path: string) => {
  const r = await fetch(MIRROR + path, { headers: { accept: "application/json" } });
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r.json();
};
const evmOf = (id: string) => "0x" + Number(id.split(".")[2]).toString(16).padStart(40, "0");
async function call(to: string, data: string): Promise<string> {
  const r = await fetch(`${MIRROR}/api/v1/contracts/call`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ data, to, estimate: false, block: "latest" }),
  });
  const body = (await r.json()) as { result?: string; _status?: unknown };
  if (!r.ok || !body.result) throw new Error(`call ${to} failed: ${r.status} ${JSON.stringify(body).slice(0, 200)}`);
  return body.result;
}

for (const id of ["0.0.15058", "0.0.1183558", "0.0.5449", "0.0.1310436"]) {
  const t = await get(`/api/v1/tokens/${id}`);
  console.log(id, t.type, JSON.stringify(t.symbol), JSON.stringify(t.name).slice(0, 40), "decimals", t.decimals, "treasury", t.treasury_account_id);
}

const pool = new Interface([
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function fee() view returns (uint24)",
  "function tickSpacing() view returns (int24)",
  "function liquidity() view returns (uint128)",
]);
for (const [name, id] of [["HBAR/SAUCE", "0.0.2661057"], ["HBAR/USDC", "0.0.9283328"]]) {
  const to = evmOf(id);
  const out: Record<string, string> = {};
  for (const fn of ["token0", "token1", "fee", "tickSpacing", "liquidity"]) out[fn] = String(pool.decodeFunctionResult(fn, await call(to, pool.encodeFunctionData(fn)))[0]);
  // slot0: read only the first two words (sqrtPriceX96, tick), which every v3 fork shares.
  const s0 = await call(to, "0x3850c7bd");
  const sqrtP = BigInt("0x" + s0.slice(2, 66));
  let tick = BigInt("0x" + s0.slice(66, 130));
  if (tick >> 255n) tick -= 1n << 256n;
  const p = (Number(sqrtP) / 2 ** 96) ** 2;
  console.log(name, id, to, JSON.stringify(out), "tick", tick.toString(), "raw price token1/token0", p.toPrecision(6));
}

const factory = new Interface(["function mintFee() view returns (uint256)"]);
const fee = factory.decodeFunctionResult("mintFee", await call(evmOf("0.0.1197038"), factory.encodeFunctionData("mintFee")))[0];
const rate = (await get("/api/v1/network/exchangerate")).current_rate;
console.log("mintFee tinycent", fee.toString(), "=", (Number(fee) / (rate.cent_equivalent / rate.hbar_equivalent) / 1e8).toFixed(4), "HBAR");
