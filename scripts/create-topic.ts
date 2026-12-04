// Creates the agent's decision log on Hedera testnet. Run once, then set HCS_TOPIC_ID to what it prints.
// Usage: npx tsx --env-file-if-exists=.env scripts/create-topic.ts
import { createTopic } from "../lib/hedera";
import { hashscanTopic } from "../lib/hcs";

const id = await createTopic("Probably: one decision an hour on where SaucerSwap V2 liquidity should sit");
console.log(`HCS_TOPIC_ID=${id}\n${hashscanTopic(id)}`);
