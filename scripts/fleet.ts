// The agent fleet on ENS (Sepolia ENSv2). Each agent is a subname of the parent name; the parent's
// `probably.fleet` record lists them, and each agent's records hold its rule and its track record.
// The owner plants generation 1. After that the agent's own key runs the fleet, under the rights the owner
// delegated in scripts/ens-setup.ts: it prunes and spawns subnames and writes the fleet's records.
// Usage: npx tsx --env-file-if-exists=.env scripts/fleet.ts <command>
//   score     local only: this week's fitness of the seed fleet
//   seed      owner: register generation 1, with records
//   evolve    agent: prune the weakest, spawn a variant of the strongest (skipped while the last generation
//             is under 5 hours old, unless --force)
//   records   agent: write every agent's track record
//   endpoints after deploying (SITE_URL set): point every name's agent-endpoint[web] and [mcp] at the site
//   show      the fleet as ENS has it
import { existsSync, readFileSync } from "node:fs";
import { Wallet, id, type ContractTransactionResponse } from "ethers";
import { ROLE_SET_RESOLVER, ZERO, contract, dns, provider, readText, registryAbi, resolverAbi } from "../lib/ens";
import { ANCHOR, SEED, agentFromContext, agentRecords, fitness, mutate, policyOf, type Agent, type Generation } from "../lib/fleet";
import { AGENT_ACCOUNT, DEFAULT_TOPIC } from "../lib/hcs";
import { liveScored, file } from "../lib/live-data";
import { describe } from "../lib/rule";

const cmd = process.argv[2] ?? "show";
const force = process.argv.includes("--force");
const WEEK = 7 * 86400;
const MIN_GAP_H = 5;
const SITE = process.env.SITE_URL || "https://github.com/Sanchay117/probably-lp-agent";
// ENSIP-26 agent-endpoint[mcp]: where other agents can query this one (app/api/mcp). Only a deployed site has one.
const MCP = process.env.SITE_URL ? `${process.env.SITE_URL.replace(/\/+$/, "")}/api/mcp` : null;
const endpoints = (): Record<string, string> => ({ "agent-endpoint[web]": `${SITE}#fleet`, ...(MCP ? { "agent-endpoint[mcp]": MCP } : {}) });
const STATE = process.env.ENS_STATE || "generated/ens.json";
type State = { parent: string; owner: string; agent?: string; registry: string; resolver: string };
const state = existsSync(STATE) ? (JSON.parse(readFileSync(STATE, "utf8")) as State) : null;
const rpc = provider();
const money = (x: number) => `${x < 0 ? "-" : "+"}$${Math.abs(x).toFixed(2)}`;
const now = new Date().toISOString().slice(0, 16) + "Z";

const ownerKey = process.env.SEPOLIA_PRIVATE_KEY;
const agentKey = process.env.HEDERA_PRIVATE_KEY; // the hourly agent's Hedera ECDSA key, reused on Sepolia
const ownerWallet = ownerKey ? new Wallet(ownerKey, rpc) : null;
const agentWallet = agentKey ? new Wallet(agentKey.startsWith("0x") ? agentKey : `0x${agentKey}`, rpc) : null;

async function send(what: string, tx: Promise<ContractTransactionResponse>) {
  const sent = await tx;
  const r = await sent.wait();
  if (!r || r.status !== 1) throw new Error(`${what} failed: ${sent.hash}`);
  console.log(`${what}: https://sepolia.etherscan.io/tx/${sent.hash} (${r.gasUsed} gas)`);
}
const setTexts = (name: string, records: Record<string, string>) => Object.entries(records).map(([k, v]) => resolverAbi.encodeFunctionData("setText", [dns(name), k, v]));

// The agent's key signs whenever it has gas; the owner's key is only a fallback for running by hand.
async function agentSigner(): Promise<Wallet> {
  if (agentWallet && (await rpc.getBalance(agentWallet.address)) > 10n ** 14n) return agentWallet;
  if (ownerWallet) {
    console.log("the agent's key is missing or has no Sepolia ETH, so the owner signs this time");
    return ownerWallet;
  }
  throw new Error("set HEDERA_PRIVATE_KEY and send its address a little Sepolia ETH");
}
const who = (w: Wallet) => (w === agentWallet ? `the agent's key ${w.address}` : `the owner ${w.address}`);

async function readFleet(s: State) {
  const resolver = contract(s.resolver, resolverAbi, rpc);
  const labels = (await readText(resolver, s.parent, "probably.fleet")).split(",").filter(Boolean);
  const fleet: Agent[] = [];
  for (const label of labels) {
    const a = agentFromContext(label, await readText(resolver, `${label}.${s.parent}`, "agent-context"));
    if (a) fleet.push(a);
  }
  const gen = Number((await readText(resolver, s.parent, "probably.generation")) || "0");
  let history: Generation[] = [];
  try {
    history = JSON.parse((await readText(resolver, s.parent, "probably.history")) || "[]");
  } catch {
    history = [];
  }
  return { fleet, gen, history };
}

async function register(s: State, signer: Wallet, label: string) {
  const registry = contract(s.registry, registryAbi, signer);
  if ((await registry.getResolver(label)) !== ZERO) return; // already registered
  const expiry = Math.floor(Date.now() / 1000) + 300 * 86400;
  // Every agent's name belongs to the owner, whoever registers it.
  await registry.register.staticCall(label, s.owner, ZERO, s.resolver, ROLE_SET_RESOLVER, expiry);
  await send(`register ${label}.${s.parent} (by ${who(signer)})`, registry.register(label, s.owner, ZERO, s.resolver, ROLE_SET_RESOLVER, expiry));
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
    console.log(`  child of twice, g${g}-${m.tag}: ${money(f.edge)}  ${m.change}`);
  }
} else if (cmd === "show") {
  if (!state) throw new Error("run scripts/ens-setup.ts first");
  const { fleet, gen, history } = await readFleet(state);
  console.log(`${state.parent}, generation ${gen}`);
  for (const a of fleet) console.log(`  ${a.label}.${state.parent}  gen ${a.generation}${a.parent ? ` from ${a.parent}` : ""}  ${a.policy.rule}`);
  for (const h of history) console.log(`  ${JSON.stringify(h)}`);
} else if (cmd === "endpoints") {
  // After the site is deployed: point the parent and every agent at it (SITE_URL must be set). The owner also
  // sets the parent's url, a key the agent can't write.
  if (!state) throw new Error("run scripts/ens-setup.ts first");
  if (!MCP) throw new Error("set SITE_URL to the deployed site first");
  const signer = ownerWallet ?? (await agentSigner());
  const { fleet } = await readFleet(state);
  const calls = [
    ...setTexts(state.parent, { ...endpoints(), ...(signer === ownerWallet ? { url: SITE } : {}) }),
    ...fleet.flatMap((a) => setTexts(`${a.label}.${state.parent}`, endpoints())),
  ];
  await send(`endpoints ${SITE}#fleet and ${MCP} (by ${who(signer)})`, contract(state.resolver, resolverAbi, signer).multicall(calls));
} else if (cmd === "seed" || cmd === "evolve" || cmd === "records") {
  if (!state) throw new Error("run scripts/ens-setup.ts first");
  const { scored, end } = await liveScored("data/live", () => {});
  const score = (a: Agent) => fitness(scored, a.policy, file.costs, end - WEEK);
  let signer: Wallet;
  let fleet: Agent[];

  if (cmd === "seed") {
    if (!ownerWallet) throw new Error("seed needs SEPOLIA_PRIVATE_KEY (the owner)");
    signer = ownerWallet;
    fleet = SEED.map((s) => ({ label: s.label, policy: policyOf(s.rule), generation: 1, parent: null, born: now }));
    for (const a of fleet) await register(state, signer, a.label);
    const calls: string[] = [];
    for (const a of fleet) {
      // Where the anchor acts and logs, attested by the owner (the agent can't change these two keys).
      const extra: Record<string, string> = a.label === ANCHOR ? { "probably.hedera-account": AGENT_ACCOUNT, "probably.hcs-topic": process.env.HCS_TOPIC_ID || DEFAULT_TOPIC } : {};
      calls.push(...setTexts(`${a.label}.${state.parent}`, agentRecords(a, SITE, { ...extra, ...endpoints() })));
    }
    const history: Generation[] = [{ g: 1, at: now, seeded: fleet.map((a) => a.label) }];
    calls.push(...setTexts(state.parent, {
      description: "Probably: a fleet of LP agents for SaucerSwap V2 on Hedera. Each subname is one agent with its own rule; every 6 hours the weakest is pruned and the strongest spawns a variant.",
      url: SITE,
      ...endpoints(),
      "probably.fleet": fleet.map((a) => a.label).join(","),
      "probably.generation": "1",
      "probably.history": JSON.stringify(history),
    }));
    await send("records for generation 1", contract(state.resolver, resolverAbi, signer).multicall(calls));
    signer = await agentSigner();
  } else {
    signer = await agentSigner();
    const read = await readFleet(state);
    fleet = read.fleet;
    if (cmd === "evolve") {
      const last = read.history[0];
      if (!force && last && Date.now() - Date.parse(last.at) < MIN_GAP_H * 3600_000) {
        console.log(`generation ${read.gen} is under ${MIN_GAP_H} hours old (${last.at}); writing track records only`);
      } else {
        const gen = read.gen + 1;
        const ranked = fleet.map((a) => ({ a, f: score(a) })).sort((x, y) => y.f.edge - x.f.edge);
        for (const r of ranked) console.log(`  ${r.a.label.padEnd(16)} ${money(r.f.edge).padStart(9)} this week, ${r.f.moves} moves`);
        const best = ranked[0];
        const worst = [...ranked].reverse().find((r) => r.a.label !== ANCHOR)!;
        // A variant of the strongest with one setting changed: never a copy of an agent already in the fleet,
        // and if possible one that would have traded differently this week.
        type Child = { a: Agent; edge: number; change: string };
        let child: Child | null = null;
        let sameAsParent: Child | null = null;
        for (let tries = 0; tries < 24 && !child; tries++) {
          const m = mutate(best.a.policy, gen * 101 + tries);
          const label = `g${gen}-${m.tag}`;
          if (fleet.some((a) => a.label === label || describe(a.policy) === describe(m.policy))) continue;
          const a: Agent = { label, policy: m.policy, generation: gen, parent: `${best.a.label}.${state.parent}`, born: now };
          const f = score(a);
          if (f.edge === best.f.edge && f.moves === best.f.moves) sameAsParent ??= { a, edge: f.edge, change: m.change };
          else child = { a, edge: f.edge, change: m.change };
        }
        child ??= sameAsParent;
        if (!child) throw new Error("no new variant found");
        const registry = contract(state.registry, registryAbi, signer);
        await registry.unregister.staticCall(BigInt(id(worst.a.label)));
        await send(`prune ${worst.a.label}.${state.parent} (${money(worst.f.edge)} this week, by ${who(signer)})`, registry.unregister(BigInt(id(worst.a.label))));
        await register(state, signer, child.a.label);
        fleet = [...fleet.filter((a) => a !== worst.a), child.a];
        const entry: Generation = {
          g: gen,
          at: now,
          pruned: { label: worst.a.label, edge: worst.f.edge },
          best: { label: best.a.label, edge: best.f.edge },
          child: { label: child.a.label, edge: child.edge, change: child.change },
        };
        const calls = [
          // Unregistering alone isn't enough: a name with no resolver falls back to the parent's (the same
          // resolver), which still holds its records. Clearing them makes a pruned agent stop resolving.
          ...setTexts(`${worst.a.label}.${state.parent}`, { description: "", "agent-context": "", "agent-endpoint[web]": "", ...(MCP ? { "agent-endpoint[mcp]": "" } : {}), "probably.record": "" }),
          ...setTexts(`${child.a.label}.${state.parent}`, agentRecords(child.a, SITE, endpoints())),
          ...setTexts(state.parent, {
            "probably.fleet": fleet.map((a) => a.label).join(","),
            "probably.generation": String(gen),
            "probably.history": JSON.stringify([entry, ...read.history].slice(0, 8)),
          }),
        ];
        await send(`records for generation ${gen}`, contract(state.resolver, resolverAbi, signer).multicall(calls));
        console.log(`generation ${gen}: pruned ${worst.a.label}, ${best.a.label} spawned ${child.a.label} (${child.change})`);
      }
    }
  }

  // Track records: this week's result for every agent, ranked.
  const rows = fleet.map((a) => ({ a, f: score(a) })).sort((x, y) => y.f.edge - x.f.edge);
  const recCalls = rows.flatMap((r, i) =>
    setTexts(`${r.a.label}.${state.parent}`, {
      "probably.record": JSON.stringify({ week: r.f.edge, moves: r.f.moves, rank: i + 1, of: rows.length, now: r.f.now, asOf: now }),
    }),
  );
  await send(`track records (by ${who(signer)})`, contract(state.resolver, resolverAbi, signer).multicall(recCalls));
} else {
  throw new Error(`unknown command ${cmd}`);
}
