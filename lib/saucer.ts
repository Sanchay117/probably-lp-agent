// Places the agent's decisions on SaucerSwap V2 testnet with a small position. Every hour the agent's
// chosen pool and width is mirrored in the testnet twin of that pool: a position that is already there and
// still in range is kept; otherwise the old one is closed (decrease, collect, unwrap, burn) and a new one is
// opened around the testnet price (half the HBAR is swapped into the pool's other token first).
// Contract and token ids: docs.saucerswap.finance (testnet table), checked on the mirror node Dec 4.
import { AccountAllowanceApproveTransaction, AccountId, ContractExecuteTransaction, ContractId, Hbar, TokenAssociateTransaction, TokenId, type Client } from "@hiero-ledger/sdk";
import { AbiCoder, Interface } from "ethers";
import { WIDTHS } from "./lp";

export const MIRROR_TESTNET = "https://testnet.mirrornode.hedera.com";
export const SAUCER_TESTNET = {
  factory: "0.0.1197038",
  npm: "0.0.1308184", // NonfungiblePositionManager
  router: "0.0.1414040",
  lpNft: "0.0.1310436",
  whbar: "0.0.15058", // the WHBAR token
  whbarHelper: "0.0.5286055", // turns WHBAR back into HBAR (SaucerSwap's docs: never approve the WHBAR contract itself)
  tokens: { SAUCE: "0.0.1183558", USDC: "0.0.5449" },
};
export type TestnetPool = { id: string; name: string; token0: string; token1: string; other: string; fee: number; spacing: number };
// Mainnet pool id -> its testnet twin (HBARX/HBAR has none on testnet).
export const TESTNET_POOLS: Record<number, TestnetPool> = {
  2: { id: "0.0.2661057", name: "HBAR/SAUCE", token0: "0.0.15058", token1: "0.0.1183558", other: "0.0.1183558", fee: 3000, spacing: 60 },
  9: { id: "0.0.9283328", name: "HBAR/USDC", token0: "0.0.5449", token1: "0.0.15058", other: "0.0.5449", fee: 3000, spacing: 60 },
};

export const evmOf = (id: string) => "0x" + Number(id.split(".")[2]).toString(16).padStart(40, "0");
const MAX128 = (1n << 128n) - 1n;

export const npmAbi = new Interface([
  "function mint((address token0,address token1,uint24 fee,int24 tickLower,int24 tickUpper,uint256 amount0Desired,uint256 amount1Desired,uint256 amount0Min,uint256 amount1Min,address recipient,uint256 deadline)) payable returns (uint256 tokenSN,uint128 liquidity,uint256 amount0,uint256 amount1)",
  "function decreaseLiquidity((uint256 tokenSN,uint128 liquidity,uint256 amount0Min,uint256 amount1Min,uint256 deadline)) payable returns (uint256 amount0,uint256 amount1)",
  "function collect((uint256 tokenSN,address recipient,uint128 amount0Max,uint128 amount1Max)) payable returns (uint256 amount0,uint256 amount1)",
  "function burn(uint256 tokenSN) payable",
  "function unwrapWHBAR(uint256 amountMinimum,address recipient) payable",
  "function refundETH() payable",
  "function multicall(bytes[] data) payable returns (bytes[] results)",
  // SaucerSwap drops Uniswap's nonce and operator words: ten words, token0 first (read off positions(3) on Dec 4).
  "function positions(uint256 tokenSN) view returns (address token0,address token1,uint24 fee,int24 tickLower,int24 tickUpper,uint128 liquidity,uint256 feeGrowthInside0LastX128,uint256 feeGrowthInside1LastX128,uint128 tokensOwed0,uint128 tokensOwed1)",
]);
export const routerAbi = new Interface([
  "function exactInput((bytes path,address recipient,uint256 deadline,uint256 amountIn,uint256 amountOutMinimum)) payable returns (uint256 amountOut)",
  "function unwrapWHBAR(uint256 amountMinimum,address recipient) payable",
  "function refundETH() payable",
  "function multicall(bytes[] data) payable returns (bytes[] results)",
]);
const factoryAbi = new Interface(["function mintFee() view returns (uint256)"]);
const helperAbi = new Interface(["function unwrapWhbar(uint256 wad)"]);

async function mirror<T>(path: string): Promise<T> {
  const r = await fetch(MIRROR_TESTNET + path, { headers: { accept: "application/json" } });
  if (!r.ok) throw new Error(`mirror ${path}: ${r.status}`);
  return (await r.json()) as T;
}

// A free, read-only contract call through the mirror node.
export async function ethCall(contractId: string, data: string): Promise<string> {
  const r = await fetch(`${MIRROR_TESTNET}/api/v1/contracts/call`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ data, to: evmOf(contractId), estimate: false, block: "latest" }),
  });
  const body = (await r.json()) as { result?: string };
  if (!r.ok || !body.result) throw new Error(`call ${contractId} failed: ${r.status} ${JSON.stringify(body).slice(0, 160)}`);
  return body.result;
}

// Current tick of a pool (first two words of slot0, shared by every v3 fork).
export async function poolTick(poolId: string): Promise<number> {
  const s0 = await ethCall(poolId, "0x3850c7bd");
  let tick = BigInt("0x" + s0.slice(66, 130));
  if (tick >> 255n) tick -= 1n << 256n;
  return Number(tick);
}

// SaucerSwap's fee for minting a position NFT, converted from US tinycents to tinybars at today's rate.
export async function mintFeeTinybar(): Promise<bigint> {
  const fee = BigInt(factoryAbi.decodeFunctionResult("mintFee", await ethCall(SAUCER_TESTNET.factory, factoryAbi.encodeFunctionData("mintFee")))[0]);
  const rate = (await mirror<{ current_rate: { cent_equivalent: number; hbar_equivalent: number } }>("/api/v1/network/exchangerate")).current_rate;
  return (fee * BigInt(rate.hbar_equivalent)) / BigInt(rate.cent_equivalent) + 1n;
}

// Ticks for a range of ±halfWidth in price around the current tick, the same convention as the replay
// (sqrt price times or divided by sqrt(1 + halfWidth)), snapped outwards to the pool's spacing.
export function rangeTicks(tick: number, halfWidth: number, spacing: number): { lower: number; upper: number } {
  const d = Math.log(1 + halfWidth) / Math.log(1.0001);
  const lower = Math.floor((tick - d) / spacing) * spacing;
  const upper = Math.ceil((tick + d) / spacing) * spacing;
  return { lower, upper: upper > lower ? upper : lower + spacing };
}

export async function hbarBalance(accountId: string): Promise<number> {
  return (await mirror<{ balance: { balance: number } }>(`/api/v1/accounts/${accountId}`)).balance.balance / 1e8;
}

export async function tokenBalance(accountId: string, tokenId: string): Promise<bigint> {
  const b = await mirror<{ tokens: { token_id: string; balance: number }[] }>(`/api/v1/accounts/${accountId}/tokens?token.id=${tokenId}`);
  return BigInt(b.tokens[0]?.balance ?? 0);
}

export async function lpSerials(accountId: string): Promise<number[]> {
  const b = await mirror<{ nfts: { serial_number: number; deleted: boolean }[] }>(`/api/v1/accounts/${accountId}/nfts?token.id=${SAUCER_TESTNET.lpNft}&order=desc&limit=25`);
  return b.nfts.filter((n) => !n.deleted).map((n) => n.serial_number);
}

export type Held = { serial: number; arm: string | null; tickLower: number; tickUpper: number; liquidity: bigint };

// The positions this account holds, each read back as one of the agent's places: pool from the token pair,
// width from the tick range (snapped to the nearest width the agent compares).
export async function heldPositions(accountId: string): Promise<Held[]> {
  const out: Held[] = [];
  for (const serial of await lpSerials(accountId)) {
    const p = npmAbi.decodeFunctionResult("positions", await ethCall(SAUCER_TESTNET.npm, npmAbi.encodeFunctionData("positions", [serial])));
    const t0 = String(p.token0).toLowerCase(), t1 = String(p.token1).toLowerCase();
    const twin = Object.entries(TESTNET_POOLS).find(([, q]) => evmOf(q.token0) === t0 && evmOf(q.token1) === t1 && q.fee === Number(p.fee));
    const lo = Number(p.tickLower), hi = Number(p.tickUpper);
    const w = Math.log(Math.pow(1.0001, (hi - lo) / 2));
    const width = WIDTHS.reduce((a, b) => (Math.abs(Math.log(1 + b.halfWidth) - w) < Math.abs(Math.log(1 + a.halfWidth) - w) ? b : a));
    out.push({ serial, arm: twin ? `${twin[0]}:${width.id}` : null, tickLower: lo, tickUpper: hi, liquidity: BigInt(p.liquidity) });
  }
  return out;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// The mirror node trails consensus by a few seconds.
async function until<T>(f: () => Promise<T>, ok: (v: T) => boolean, tries = 12): Promise<T> {
  for (let i = 0; ; i++) {
    const v = await f();
    if (ok(v) || i >= tries) return v;
    await sleep(2500);
  }
}

export type Exec = { what: string; txId: string; fee: number; gas: number }; // fee in HBAR

// "0.0.123@1733300000.123456789" -> "0.0.123-1733300000-123456789", the form the mirror node and HashScan take.
export const txPath = (txId: string) => txId.replace("@", "-").replace(/\.(\d+)$/, "-$1");

function revertText(hex: string): string {
  if (!hex?.startsWith("0x08c379a0")) return hex || "no reason given";
  try {
    return String(AbiCoder.defaultAbiCoder().decode(["string"], "0x" + hex.slice(10))[0]);
  } catch {
    return hex;
  }
}

async function execute(client: Client, contractId: string, data: string, gas: number, payTinybar: bigint, what: string): Promise<Exec> {
  const tx = await new ContractExecuteTransaction()
    .setContractId(ContractId.fromString(contractId))
    .setGas(gas)
    .setPayableAmount(Hbar.fromTinybars(payTinybar.toString()))
    .setFunctionParameters(Buffer.from(data.slice(2), "hex"))
    .execute(client);
  const txId = tx.transactionId.toString();
  try {
    const record = await tx.getRecord(client);
    return { what, txId, fee: record.transactionFee.toTinybars().toNumber() / 1e8, gas: record.contractFunctionResult?.gasUsed?.toNumber() ?? 0 };
  } catch (e) {
    // A revert fails the receipt; the reason is on the mirror node a few seconds later.
    await sleep(5000);
    const why = await mirror<{ error_message?: string }>(`/api/v1/contracts/results/${txPath(txId)}`).then((r) => revertText(r.error_message ?? ""), () => "");
    throw new Error(`${what} failed (${txId}): ${why || (e as Error).message}`);
  }
}

// One-off account setup, skipping whatever is already in place: associate the tokens and the position NFT,
// and let the position manager and router move SAUCE and USDC, and the position manager burn the NFT.
export async function setup(client: Client, accountId: string): Promise<Exec[]> {
  const out: Exec[] = [];
  const have = new Set((await mirror<{ tokens: { token_id: string }[] }>(`/api/v1/accounts/${accountId}/tokens?limit=100`)).tokens.map((t) => t.token_id));
  const need = [SAUCER_TESTNET.tokens.SAUCE, SAUCER_TESTNET.tokens.USDC, SAUCER_TESTNET.whbar, SAUCER_TESTNET.lpNft].filter((t) => !have.has(t));
  if (need.length) {
    const tx = await new TokenAssociateTransaction().setAccountId(accountId).setTokenIds(need.map((t) => TokenId.fromString(t))).execute(client);
    const record = await tx.getRecord(client);
    out.push({ what: `associate ${need.join(", ")}`, txId: tx.transactionId.toString(), fee: record.transactionFee.toTinybars().toNumber() / 1e8, gas: 0 });
  }
  const fungible = (await mirror<{ allowances: { token_id: string; spender: string; amount: number }[] }>(`/api/v1/accounts/${accountId}/allowances/tokens?limit=100`)).allowances;
  const nfts = (await mirror<{ allowances: { token_id: string; spender: string; approved_for_all: boolean }[] }>(`/api/v1/accounts/${accountId}/allowances/nfts?limit=100`)).allowances;
  const owner = AccountId.fromString(accountId);
  const approve = new AccountAllowanceApproveTransaction();
  let any = false;
  const pairs = [
    ...[SAUCER_TESTNET.tokens.SAUCE, SAUCER_TESTNET.tokens.USDC].flatMap((t) => [[t, SAUCER_TESTNET.npm], [t, SAUCER_TESTNET.router]]),
    [SAUCER_TESTNET.whbar, SAUCER_TESTNET.whbarHelper], // closing a position pays out WHBAR, which the helper unwraps
  ];
  for (const [token, spender] of pairs)
    if (!fungible.some((a) => a.token_id === token && a.spender === spender && a.amount > 1e11)) {
      approve.approveTokenAllowance(token, owner, spender, 1_000_000_000_000);
      any = true;
    }
  if (!nfts.some((a) => a.token_id === SAUCER_TESTNET.lpNft && a.spender === SAUCER_TESTNET.npm && a.approved_for_all)) {
    approve.approveTokenNftAllowanceAllSerials(SAUCER_TESTNET.lpNft, owner, SAUCER_TESTNET.npm);
    any = true;
  }
  if (any) {
    const tx = await approve.execute(client);
    const record = await tx.getRecord(client);
    out.push({ what: "allow the position manager and router", txId: tx.transactionId.toString(), fee: record.transactionFee.toTinybars().toNumber() / 1e8, gas: 0 });
  }
  return out;
}

// Swap HBAR into a token through the pool (exact input, refund any HBAR left).
export async function swapHbarFor(client: Client, me: string, pool: TestnetPool, tinybar: bigint): Promise<Exec> {
  const path = "0x" + [evmOf(SAUCER_TESTNET.whbar), pool.fee.toString(16).padStart(6, "0"), evmOf(pool.other)].map((x) => x.replace(/^0x/, "")).join("");
  const deadline = Math.floor(Date.now() / 1000) + 600;
  const swap = routerAbi.encodeFunctionData("exactInput", [{ path, recipient: me, deadline, amountIn: tinybar, amountOutMinimum: 0 }]);
  const data = routerAbi.encodeFunctionData("multicall", [[swap, routerAbi.encodeFunctionData("refundETH")]]);
  // Gas limits leave about 1.5x headroom over what each call used on Dec 4 (swap 197k, close 247k, open
  // 796k, unwrap 808k). Fees follow the gas used, not the limit (measured: same fee at 1M and 320k).
  return execute(client, SAUCER_TESTNET.router, data, 600_000, tinybar, `swap ${Number(tinybar) / 1e8} HBAR for ${pool.name.split("/")[1]}`);
}

// Turn any WHBAR the account holds (closing a position pays out WHBAR) back into HBAR, 1:1.
export async function unwrapAll(client: Client, accountId: string): Promise<Exec[]> {
  const wad = await tokenBalance(accountId, SAUCER_TESTNET.whbar);
  if (wad === 0n) return [];
  return [await execute(client, SAUCER_TESTNET.whbarHelper, helperAbi.encodeFunctionData("unwrapWhbar", [wad]), 1_200_000, 0n, `unwrap ${Number(wad) / 1e8} WHBAR`)];
}

// Open a position of about `hbar` HBAR in total value: half swapped into the other token, half as HBAR.
export async function openPosition(client: Client, accountId: string, me: string, pool: TestnetPool, halfWidth: number, hbar: number, txs: Exec[] = []): Promise<number> {
  const half = BigInt(Math.round((hbar / 2) * 1e8));
  const hbarIs0 = pool.token0 === SAUCER_TESTNET.whbar;
  // Swap only what's missing: tokens left over from the last position count towards the other half.
  const before = await tokenBalance(accountId, pool.other);
  const price = Math.pow(1.0001, await poolTick(pool.id)); // token1 raw per token0 raw
  const haveTinybar = BigInt(Math.floor(hbarIs0 ? Number(before) / price : Number(before) * price));
  let other = before;
  if (haveTinybar < (half * 9n) / 10n) {
    txs.push(await swapHbarFor(client, me, pool, half - haveTinybar));
    other = await until(() => tokenBalance(accountId, pool.other), (b) => b > before);
  }
  const tick = await poolTick(pool.id);
  const { lower, upper } = rangeTicks(tick, halfWidth, pool.spacing);
  const params = {
    token0: evmOf(pool.token0), token1: evmOf(pool.token1), fee: pool.fee, tickLower: lower, tickUpper: upper,
    amount0Desired: hbarIs0 ? half : other, amount1Desired: hbarIs0 ? other : half, amount0Min: 0, amount1Min: 0,
    recipient: me, deadline: Math.floor(Date.now() / 1000) + 600,
  };
  const fee = await mintFeeTinybar();
  const data = npmAbi.encodeFunctionData("multicall", [[npmAbi.encodeFunctionData("mint", [params]), npmAbi.encodeFunctionData("refundETH")]]);
  const known = new Set(await lpSerials(accountId));
  txs.push(await execute(client, SAUCER_TESTNET.npm, data, 1_200_000, half + (fee * 11n) / 10n, `open ${pool.name} ±${+(halfWidth * 100).toFixed(1)}% (ticks ${lower} to ${upper})`));
  const serials = await until(() => lpSerials(accountId), (s) => s.some((x) => !known.has(x)));
  const serial = serials.find((x) => !known.has(x));
  if (serial === undefined) throw new Error("minted, but the new position NFT hasn't shown up on the mirror node yet");
  return serial;
}

// Close a position: take out all liquidity, collect it with the fees earned, turn WHBAR back into HBAR, burn.
export async function closePosition(client: Client, me: string, held: Held): Promise<Exec> {
  const deadline = Math.floor(Date.now() / 1000) + 600;
  const serial = held.serial;
  const calls = [
    ...(held.liquidity > 0n ? [npmAbi.encodeFunctionData("decreaseLiquidity", [{ tokenSN: serial, liquidity: held.liquidity, amount0Min: 0, amount1Min: 0, deadline }])] : []),
    npmAbi.encodeFunctionData("collect", [{ tokenSN: serial, recipient: me, amount0Max: MAX128, amount1Max: MAX128 }]),
    npmAbi.encodeFunctionData("unwrapWHBAR", [0, me]),
    npmAbi.encodeFunctionData("burn", [serial]),
  ];
  return execute(client, SAUCER_TESTNET.npm, npmAbi.encodeFunctionData("multicall", [calls]), 800_000, 0n, `close position #${serial}`);
}

export type Placement = { arm: string; pos: number | null; txs: Exec[]; note: string };

// Make the testnet account hold `armId` (e.g. "2:w1", or "out"). Keeps a position already in that pool and
// width while the testnet price is inside it (the replay's rule: re-centre only when the price leaves the
// range), closes anything else, then opens the new place. Places without a testnet twin are held as HBAR.
// Every transaction sent goes into `txs` as it lands, so a caller still has them if a later step fails.
export async function placeOnTestnet(client: Client, accountId: string, me: string, armId: string, opts: { sizeHbar: number; reserveHbar: number }, txs: Exec[] = []): Promise<Placement> {
  const [poolPart, widthId] = armId.split(":");
  const twin = armId === "out" ? undefined : TESTNET_POOLS[Number(poolPart)];
  const width = WIDTHS.find((w) => w.id === widthId);
  const held = await heldPositions(accountId);
  let keep: Held | undefined;
  if (twin && width) {
    const tick = await poolTick(twin.id);
    keep = held.find((p) => p.arm === armId && p.liquidity > 0n && tick >= p.tickLower && tick < p.tickUpper);
  }
  for (const p of held) if (p !== keep) txs.push(await closePosition(client, me, p));
  txs.push(...(await setup(client, accountId)));
  txs.push(...(await unwrapAll(client, accountId)));
  if (keep) return { arm: armId, pos: keep.serial, txs, note: "already there" };
  if (!twin || !width) return { arm: "out", pos: null, txs, note: armId === "out" ? "sitting out" : "no testnet twin of this pool; holding HBAR" };
  const balance = await until(() => hbarBalance(accountId), () => true, 0);
  if (balance < opts.sizeHbar + opts.reserveHbar) return { arm: "out", pos: null, txs, note: `balance ${balance.toFixed(1)} HBAR is below ${opts.sizeHbar + opts.reserveHbar}; not opening` };
  const serial = await openPosition(client, accountId, me, twin, width.halfWidth, opts.sizeHbar, txs);
  return { arm: armId, pos: serial, txs, note: held.length ? "moved" : "opened" };
}
