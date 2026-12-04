// Creates a fresh Sepolia key in .env for the ENS fleet (the key is never printed) and prints the address
// to fund with Sepolia ETH. It pays gas for the parent name, the agents' subnames and their records.
// Usage: npx tsx scripts/new-sepolia-key.ts
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { Wallet } from "ethers";

const env = existsSync(".env") ? readFileSync(".env", "utf8") : "";
if (/^SEPOLIA_PRIVATE_KEY=/m.test(env)) throw new Error(".env already has SEPOLIA_PRIVATE_KEY; not replacing it");
const wallet = Wallet.createRandom();
const lead = env && !env.endsWith("\n") ? "\n" : "";
appendFileSync(".env", `${lead}# Sepolia key for the ENS fleet, generated ${new Date().toISOString().slice(0, 10)}. Test key only.\nSEPOLIA_PRIVATE_KEY=${wallet.privateKey}\nSEPOLIA_ADDRESS=${wallet.address}\n`);
console.log(`saved to .env; Sepolia address to fund: ${wallet.address}`);
