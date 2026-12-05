// Does this hour still need deciding by this runner? Plain Node with no packages, so a scheduled run with
// nothing to do ends in seconds. Prints why, and writes due=true|false to $GITHUB_OUTPUT when it exists.
//   node scripts/hour-due.mjs
// HCS_TOPIC_ID picks the log (default: the public one). QUIET_MINUTES=10-25 leaves those minutes of every
// hour to another runner (scripts/run-hourly.ts acts at minute 12), so two runners never log the same hour.
import { appendFileSync } from "node:fs";

const topic = process.env.HCS_TOPIC_ID || "0.0.11729848";
const [from, to] = (process.env.QUIET_MINUTES || "").split("-").map(Number);
const now = new Date();
const hour = Math.floor(now.getTime() / 3_600_000) * 3600;

let due = true;
let why = "not logged yet";
if (now.getUTCMinutes() >= from && now.getUTCMinutes() < to) {
  due = false;
  why = `minutes ${from} to ${to} of the hour are left to the other runner`;
} else {
  try {
    const res = await fetch(`https://testnet.mirrornode.hedera.com/api/v1/topics/${topic}/messages?order=desc&limit=1`);
    const last = (await res.json()).messages?.[0];
    const t = last ? JSON.parse(Buffer.from(last.message, "base64").toString()).t : 0;
    if (t >= hour) {
      due = false;
      why = `already logged as #${last.sequence_number}`;
    }
  } catch (e) {
    why = `couldn't read the log (${e.message}), so the agent checks again itself`;
  }
}
console.log(`${new Date(hour * 1000).toISOString().slice(0, 13)}:00 UTC: ${due ? "due" : "nothing to do"}, ${why}`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `due=${due}\n`);
