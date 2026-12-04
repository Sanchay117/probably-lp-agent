// The agent fleet on ENS (Sepolia ENSv2). Each agent is a subname of the parent name; the parent's
// `probably.fleet` record lists them, and each agent's records hold its rule and track record.
// Usage:
//   npx tsx --env-file-if-exists=.env scripts/fleet.ts score    # local only: this week's fitness of the seed fleet
//   npx tsx --env-file-if-exists=.env scripts/fleet.ts seed     # register generation 1 as subnames, with records
//   npx tsx --env-file-if-exists=.env scripts/fleet.ts evolve   # score on live swaps, prune the weakest, spawn a variant
//   npx tsx --env-file-if-exists=.env scripts/fleet.ts show     # the fleet as ENS has it
import { existsSync, readFileSync } from "node:fs";
import { Wallet, id, type ContractTransactionResponse } from "ethers";
import { ZERO, contract, dns, provider, readText, registryAbi, resolverAbi } from "../lib/ens";
import { ANCHOR, SEED, agentFromContext, agentRecords, fitness, mutate, policyOf, type Agent } from "../lib/fleet";
import { liveScored, file } from "../lib/live-data";
import { describe } from "../lib/rule";

const cmd = process.argv[2] ?? "show";
const WEEK = 7 * 86400;
const SITE = process.env.SITE_URL || "https://github.com/Sanchay117/probably-lp-agent";
const state = existsSync("generated/ens.json") ? (JSON.parse(readFileSync("generated/ens.json", "utf8")) as { parent: string; registry: string; resolver: string }) : null;
const rpc = provider();
const ROLE_SET_RESOLVER = 1n << 24n;
const money = (x: number) => `${x < 0 ? "-" : "+"}$${Math.abs(x).toFixed(2)}`;

async function send(what: string, tx: Promise<ContractTransactionResponse>) {
  const sent = await tx;
  const r = await sent.wait();
  if (!r || r.status !== 1) throw new Error(`${what} failed: ${sent.hash}`);
  console.log(`${what}: https://sepolia.etherscan.io/tx/${sent.hash} (${r.gasUsed} gas)`);
}
const setTexts = (name: string, records: Record<string, string>) => Object.entries(records).map(([k, v]) => resolverAbi.encodeFunctionData("setText", [dns(name), k, v]));

async function readFleet(): Promise<Agent[]> {
  if (!state) throw new Error("run scripts/ens-setup.ts first");
  const resolver = contract(state.resolver, resolverAbi, rpc);
  const labels = (await readText(resolver, state.parent, "probably.fleet")).split(",").filter(Boolean);
  const out: Agent[] = [];
  for (const label of labels) {
    const a = agentFromContext(label, await readText(resolver, `${label}.${state.parent}`, "agent-context"));
    if (a) out.push(a);
  }
  return out;
}

if (cmd === "score") {
  const { scored, end } = await liveScored();
  console.log(`\nfitness over ${new Date((end - WEEK) * 1000).toISOString().slice(0, 13)}h to now, $ per $1,000 over holding:`);
  for (const s of SEED) {
    const f = fitness(scored, policyOf(s.rule), file.costs, end - WEEK);
    console.log(`  ${s.label.padEnd(8)} ${money(f.edge).padStart(9)}  ${f.moves} moves, now ${f.now}   ${describe(policyOf(s.rule))}`);
  }
  for (let g = 2; g <= 6; g++) {
    const m = mutate(policyOf(SEED[4].rule), g);
    const f = fitness(scored, m.policy, file.costs, end - WEEK);
    console.log(`  child of twice, g${g}-${m.tag}: ${money(f.edge)}  ${m.policy.rule}`);
  }
} else if (cmd === "show") {
  for (const a of await readFleet()) console.log(`${a.label}.${state!.parent}  gen ${a.generation}${a.parent ? ` from ${a.parent}` : ""}  ${a.policy.rule}`);
} else if (cmd === "seed" || cmd === "evolve") {
  if (!state) throw new Error("run scripts/ens-setup.ts first");
  const owner = new Wallet(process.env.SEPOLIA_PRIVATE_KEY ?? "", rpc);
  const registry = contract(state.registry, registryAbi, owner);
  const resolver = contract(state.resolver, resolverAbi, owner);
  const expiry = Math.floor(Date.now() / 1000) + 300 * 86400;
  const now = new Date().toISOString().slice(0, 16) + "Z";
  const register = async (label: string) => {
    if ((await registry.getResolver(label)) !== ZERO) return; // already registered
    await registry.register.staticCall(label, owner.address, ZERO, state.resolver, ROLE_SET_RESOLVER, expiry);
    await send(`register ${label}.${state.parent}`, registry.register(label, owner.address, ZERO, state.resolver, ROLE_SET_RESOLVER, expiry));
  };
  const { scored, end } = await liveScored("data/live", () => {});
  const score = (a: Agent) => fitness(scored, a.policy, file.costs, end - WEEK);

  let fleet: Agent[];
  let gen: number;
  let history: string[];
  const calls: string[] = [];
  if (cmd === "seed") {
    gen = 1;
    fleet = SEED.map((s) => ({ label: s.label, policy: policyOf(s.rule), generation: 1, parent: null, born: now }));
    history = [`g1: seeded ${fleet.map((a) => a.label).join(", ")}`];
    for (const a of fleet) await register(a.label);
    for (const a of fleet) calls.push(...setTexts(`${a.label}.${state.parent}`, agentRecords(a, SITE)));
  } else {
    fleet = await readFleet();
    gen = Number((await readText(resolver, state.parent, "probably.generation")) || "1") + 1;
    history = JSON.parse((await readText(resolver, state.parent, "probably.history")) || "[]");
    const ranked = fleet.map((a) => ({ a, f: score(a) })).sort((x, y) => y.f.edge - x.f.edge);
    for (const r of ranked) console.log(`  ${r.a.label.padEnd(16)} ${money(r.f.edge).padStart(9)} this week, ${r.f.moves} moves`);
    const best = ranked[0];
    const worst = [...ranked].reverse().find((r) => r.a.label !== ANCHOR)!;
    // A variant of the strongest: one setting changed, never a copy of an agent already in the fleet.
    let child: Agent | null = null;
    for (let tries = 0; tries < 8 && !child; tries++) {
      const m = mutate(best.a.policy, gen * 101 + tries);
      const label = `g${gen}-${m.tag}`;
      if (fleet.some((a) => a.label === label || describe(a.policy) === describe(m.policy))) continue;
      child = { label, policy: m.policy, generation: gen, parent: `${best.a.label}.${state.parent}`, born: now };
    }
    if (!child) throw new Error("no new variant found");
    await registry.unregister.staticCall(BigInt(id(worst.a.label)));
    await send(`prune ${worst.a.label}.${state.parent} (${money(worst.f.edge)} this week)`, registry.unregister(BigInt(id(worst.a.label))));
    await register(child.label);
    calls.push(...setTexts(`${child.label}.${state.parent}`, agentRecords(child, SITE)));
    fleet = [...fleet.filter((a) => a !== worst.a), child];
    history = [`g${gen}: pruned ${worst.a.label} (${money(worst.f.edge)}), ${best.a.label} (${money(best.f.edge)}) spawned ${child.label}`, ...history].slice(0, 8);
  }
  // The fleet list, the generation and the history live on the parent name, so the site needs only the name.
  calls.push(...setTexts(state.parent, {
    description: "Probably: a fleet of LP agents for SaucerSwap V2 on Hedera. Each subname is one agent with its own rule; the weakest is pruned each generation.",
    url: SITE,
    "agent-endpoint[web]": `${SITE}#fleet`,
    "probably.fleet": fleet.map((a) => a.label).join(","),
    "probably.generation": String(gen),
    "probably.history": JSON.stringify(history),
  }));
  await send(`records for generation ${gen}`, resolver.multicall(calls));
  // Track records, written by the hourly agent's key when it has gas (it may set only this key).
  const writerKey = process.env.HEDERA_PRIVATE_KEY;
  const writer = writerKey ? new Wallet(writerKey.startsWith("0x") ? writerKey : `0x${writerKey}`, rpc) : null;
  const useAgent = writer && (await rpc.getBalance(writer.address)) > 10n ** 15n;
  const records = fleet.map((a) => ({ a, f: score(a) })).sort((x, y) => y.f.edge - x.f.edge);
  const recCalls = records.flatMap((r, i) => setTexts(`${r.a.label}.${state.parent}`, {
    "probably.record": JSON.stringify({ week: r.f.edge, moves: r.f.moves, rank: i + 1, of: records.length, now: r.f.now, asOf: now }),
  }));
  await send(`track records${useAgent ? ` (signed by the agent's key ${writer!.address})` : ""}`, contract(state.resolver, resolverAbi, useAgent ? writer! : owner).multicall(recCalls));
} else {
  throw new Error(`unknown command ${cmd}`);
}
