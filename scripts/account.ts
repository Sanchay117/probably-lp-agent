// Prints the agent's Hedera testnet account (found from the key in .env), its HBAR balance and tokens.
// Usage: npx tsx --env-file-if-exists=.env scripts/account.ts
import { PrivateKey } from "@hiero-ledger/sdk";

const MIRROR = "https://testnet.mirrornode.hedera.com";
const raw = (process.env.HEDERA_PRIVATE_KEY ?? "").replace(/^0x/, "");
if (!raw) throw new Error("no HEDERA_PRIVATE_KEY in .env");
const evm = `0x${PrivateKey.fromStringECDSA(raw).publicKey.toEvmAddress()}`;
const res = await fetch(`${MIRROR}/api/v1/accounts/${evm}`, { headers: { accept: "application/json" } });
if (!res.ok) {
  console.log(`${evm}: no testnet account yet (mirror node ${res.status}); fund it from the faucet`);
} else {
  const a = (await res.json()) as { account: string; balance: { balance: number; tokens: { token_id: string; balance: number }[] }; key: unknown; max_automatic_token_associations: number };
  console.log(`${evm} -> ${a.account}`);
  console.log(`balance ${(a.balance.balance / 1e8).toFixed(4)} HBAR; key ${a.key ? "set" : "not yet (hollow until its first signed transaction)"}; auto-associations ${a.max_automatic_token_associations}`);
  for (const t of a.balance.tokens) console.log(`  token ${t.token_id}: ${t.balance}`);
}
