// Creates a fresh Hedera testnet ECDSA key in .env (the key is never printed) and prints the EVM address
// to fund from the faucet. Sending testnet HBAR to a new address creates its account.
// Usage: npx tsx scripts/new-key.ts
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { PrivateKey } from "@hiero-ledger/sdk";

const env = existsSync(".env") ? readFileSync(".env", "utf8") : "";
if (/^HEDERA_PRIVATE_KEY=/m.test(env)) throw new Error(".env already has HEDERA_PRIVATE_KEY; not replacing it");
const key = PrivateKey.generateECDSA();
const evm = `0x${key.publicKey.toEvmAddress()}`;
const lead = env && !env.endsWith("\n") ? "\n" : "";
appendFileSync(".env", `${lead}# Hedera testnet operator, generated ${new Date().toISOString().slice(0, 10)}. Test key only.\nHEDERA_PRIVATE_KEY=${key.toStringRaw()}\nHEDERA_EVM_ADDRESS=${evm}\n`);
console.log(`saved to .env; EVM address to fund: ${evm}`);
