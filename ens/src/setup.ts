/**
 * Sets up Nametag's ENS identities on Sepolia ENSv2 (SPEC section 3, "ens/"). Idempotent: every step
 * reads chain state first and only writes what is missing. So that a rerun after a crash or a receipt
 * timeout never repeats a payment, a top-up or a registration, it also:
 *  - stops if the deployer or the agent has a transaction still pending; rerun once it has landed
 *  - saves each agent's ERC-8004 id to the deployments file as soon as it exists
 *  - refuses to register an agent whose account already holds an ERC-8004 entry that was never saved
 *
 *  1. Register the parent `.eth` name to the deployer: commit-reveal through the ETHRegistrar, fee paid
 *     in the registrar's MockUSDC (free to mint).
 *  2. Deploy one PermissionedResolver for the parent and every name under it, and set it on the parent.
 *  3. Deploy a UserRegistry as the parent's subregistry, so subnames are real tokens.
 *  4. For each agent: fund its account, register it in the ERC-8004 Identity Registry with metadata
 *     `ens` = its name (from its own account), create its subname, and write its records, including
 *     the ENSIP-25 link back to the ERC-8004 entry, and the pool, hook and payment preference once the
 *     pool is deployed (script/Deploy.s.sol).
 *  5. Give the keeper's own key the setText role for `nametag.score` and the keys it clears to prune.
 *  6. Give the page's wallet (the faucet) ROLE_REGISTRAR on our UserRegistry, for visitor names (ADR-0006).
 *
 * Usage: npm run ens:setup [-- <agent label> ...]   (default: steady)
 *        npm run ens:setup -- --keeper                (step 5 only: the keeper's setter roles)
 */
import {
  encodeFunctionData,
  keccak256,
  labelhash,
  namehash,
  parseAbi,
  parseEther,
  parseEventLogs,
  stringToHex,
  toHex,
  zeroAddress,
  type Address,
  type Hash,
  type Hex,
} from "viem";
import { createSubname, deploySubregistry, deployVerifiableProxy, grantResolverRoles, setParent, setRecords, setResolver, setSubregistry } from "@ensdomains/ensjs/wallet/v2";

import {
  erc20Abi,
  ethRegistrarAbi,
  factoryAbi,
  identityRegistryAbi,
  permissionedResolverAbi,
  registryAbi,
} from "./abis.ts";
import { readDeployments, writeDeployments, type Deployments } from "./deployments.ts";
import { dnsEncode } from "./dns.ts";
import { deployerKey, fleetKey, publicClient, redact, walletFor } from "./env.ts";
import { holdKey } from "./lock.ts";
import { erc7930, registrationKey } from "./interop.ts";
import { PRUNED_KEYS } from "./keeper-keys.ts";
import { readsBack, resolveAddr, resolveText } from "./records.ts";

/** First choice, then the fallbacks agreed for the build (docs/BUILD_PLAN.md "Fallbacks"). */
const PARENT_LABELS = ["nametag", "nametags", "nametaghook", "nametagxyz"];
const DURATION = 365n * 24n * 60n * 60n;
/** Every regular and admin role (one bit per 4-bit nybble), as ensjs grants by default. */
const ALL_ROLES = BigInt(`0x${"1".repeat(64)}`);
/** What the deployer holds on each fleet subname token: set its resolver and subregistry, plus their admin roles. */
const SUBNAME_ROLES = ((1n << 24n) | (1n << 20n)) | (((1n << 24n) | (1n << 20n)) << 128n);
const AGENT_GAS_FLOOR = parseEther("0.005");
const AGENT_GAS_TOP_UP = parseEther("0.01");
const LIVE_URL = "https://nametag.hacklabs.in";
const ROLES: Record<string, string> = {
  steady: "benign two-sided rebalancing",
  sniper: "informed flow: trades just ahead of a known price move",
  "steady-2": "regrown clone of steady: the same benign two-sided rebalancing, slower",
};
/** PermissionedResolver role for `setText`; a setter grant scopes it to one key (docs/notes/ensv2-writes.md). */
const ROLE_SET_TEXT = 1n << 4n;

const deployer = walletFor(deployerKey());
const me = deployer.account.address;
let lastBlock = 0n;

async function mined(what: string, hash: Hash) {
  const r = await publicClient.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`${what} reverted: ${hash}`);
  if (r.blockNumber > lastBlock) lastBlock = r.blockNumber;
  console.log(`  ${what}: ${hash} (block ${r.blockNumber})`);
  return r;
}

/** Stops if `who` has sent a transaction that is not yet mined: its outcome is unknown, so nothing may
 *  be sent again until it lands (AGENTS.md, money safety). */
async function nothingPending(who: string, address: Address) {
  const [latest, pending] = await Promise.all([
    publicClient.getTransactionCount({ address, blockTag: "latest" }),
    publicClient.getTransactionCount({ address, blockTag: "pending" }),
  ]);
  if (pending !== latest) throw new Error(`${who} ${address} has ${pending - latest} transaction(s) pending; rerun once they are mined`);
}

async function hasCode(a: Address) {
  return ((await publicClient.getCode({ address: a })) ?? "0x") !== "0x";
}

async function sleep(ms: number) {
  await new Promise((r) => setTimeout(r, ms));
}

// ---------------------------------------------------------------- 1. parent name

async function chooseParent(d: Deployments): Promise<string> {
  for (const label of PARENT_LABELS) {
    const owner = await publicClient.readContract({ address: d.ens.ethRegistry, abi: registryAbi, functionName: "getOwner", args: [BigInt(labelhash(label))] });
    if (owner === me) return label;
    const free = await publicClient.readContract({ address: d.ens.ethRegistrar, abi: ethRegistrarAbi, functionName: "isAvailable", args: [label] });
    if (free) return label;
    console.log(`  ${label}.eth is taken by ${owner}; trying the next fallback`);
  }
  throw new Error("every parent name choice is taken");
}

async function registerParent(d: Deployments, label: string) {
  const owner = await publicClient.readContract({ address: d.ens.ethRegistry, abi: registryAbi, functionName: "getOwner", args: [BigInt(labelhash(label))] });
  if (owner === me) {
    console.log(`  ${label}.eth already belongs to the deployer`);
    return;
  }
  const [base, premium] = await publicClient.readContract({ address: d.ens.ethRegistrar, abi: ethRegistrarAbi, functionName: "getRegisterPrice", args: [label, DURATION, d.ens.mockUSDC] });
  const cost = base + premium; // MockUSDC, 6 decimals
  const balance = await publicClient.readContract({ address: d.ens.mockUSDC, abi: erc20Abi, functionName: "balanceOf", args: [me] });
  if (balance < cost) {
    await mined(`mint ${cost - balance} MockUSDC base units (6 decimals)`, await deployer.writeContract({ address: d.ens.mockUSDC, abi: erc20Abi, functionName: "mint", args: [me, cost - balance] }));
  }
  const allowance = await publicClient.readContract({ address: d.ens.mockUSDC, abi: erc20Abi, functionName: "allowance", args: [me, d.ens.ethRegistrar] });
  if (allowance < cost) {
    await mined(`approve ${cost} MockUSDC base units`, await deployer.writeContract({ address: d.ens.mockUSDC, abi: erc20Abi, functionName: "approve", args: [d.ens.ethRegistrar, cost] }));
  }

  const secret = toHex(crypto.getRandomValues(new Uint8Array(32)));
  const args = [label, me, secret, zeroAddress, zeroAddress, DURATION, "0x".padEnd(66, "0") as Hex] as const;
  const commitment = await publicClient.readContract({ address: d.ens.ethRegistrar, abi: ethRegistrarAbi, functionName: "makeCommitment", args });
  const committed = await mined("commit", await deployer.writeContract({ address: d.ens.ethRegistrar, abi: ethRegistrarAbi, functionName: "commit", args: [commitment] }));
  const minAge = await publicClient.readContract({ address: d.ens.ethRegistrar, abi: ethRegistrarAbi, functionName: "MIN_COMMITMENT_AGE" });
  const { timestamp } = await publicClient.getBlock({ blockNumber: committed.blockNumber });
  console.log(`  waiting ${minAge}s for the commitment to age`);
  while ((await publicClient.getBlock()).timestamp < timestamp + minAge + 1n) await sleep(6_000);

  await mined(
    `register ${label}.eth`,
    await deployer.writeContract({
      address: d.ens.ethRegistrar,
      abi: ethRegistrarAbi,
      functionName: "register",
      args: [label, me, secret, zeroAddress, zeroAddress, DURATION, d.ens.mockUSDC, args[6]],
    }),
  );
  const after = await publicClient.readContract({ address: d.ens.ethRegistry, abi: registryAbi, functionName: "getOwner", args: [BigInt(labelhash(label))] });
  if (after !== me) throw new Error(`${label}.eth owner is ${after} after registering`);
}

// ---------------------------------------------------------------- 2 and 3. resolver and subregistry

async function proxy(d: Deployments, what: string, saltLabel: string, deploy: (salt: bigint) => Promise<Hash>) {
  const salt = BigInt(keccak256(stringToHex(saltLabel)));
  const at = await publicClient.readContract({ address: d.ens.verifiableFactory, abi: factoryAbi, functionName: "predictProxyAddress", args: [me, salt] });
  if (await hasCode(at)) {
    console.log(`  ${what} already at ${at}`);
    return at;
  }
  await mined(`deploy ${what} at ${at}`, await deploy(salt));
  if (!(await hasCode(at))) throw new Error(`${what} has no code at ${at}`);
  return at;
}

async function setUpParent(d: Deployments, label: string) {
  const resolverInit = encodeFunctionData({ abi: permissionedResolverAbi, functionName: "initialize", args: [[{ account: me, roleBitmap: ALL_ROLES }], []] });
  const resolver = await proxy(d, "PermissionedResolver", "nametag/resolver", (salt) =>
    deployVerifiableProxy(deployer, { factoryAddress: d.ens.verifiableFactory, implAddress: d.ens.permissionedResolverImpl, callData: resolverInit, salt }),
  );
  const current = await publicClient.readContract({ address: d.ens.ethRegistry, abi: registryAbi, functionName: "getResolver", args: [label] });
  if (current.toLowerCase() !== resolver.toLowerCase()) {
    await mined(`set ${label}.eth resolver`, await setResolver(deployer, { label, registryAddress: d.ens.ethRegistry, resolverAddress: resolver }));
  }

  const subregistry = await proxy(d, "UserRegistry", "nametag/subregistry", (salt) =>
    deploySubregistry(deployer, { factoryAddress: d.ens.verifiableFactory, implAddress: d.ens.userRegistryImpl, adminAddress: me, roleBitmap: ALL_ROLES, salt }),
  );
  const currentSub = await publicClient.readContract({ address: d.ens.ethRegistry, abi: registryAbi, functionName: "getSubregistry", args: [label] });
  if (currentSub.toLowerCase() !== subregistry.toLowerCase()) {
    await mined(`set ${label}.eth subregistry`, await setSubregistry(deployer, { registryAddress: d.ens.ethRegistry, label, subregistryAddress: subregistry }));
  }
  const [parentRegistry, parentLabel] = await publicClient.readContract({ address: subregistry, abi: registryAbi, functionName: "getParent" });
  if (parentRegistry.toLowerCase() !== d.ens.ethRegistry.toLowerCase() || parentLabel !== label) {
    await mined("set the subregistry's parent", await setParent(deployer, { registryAddress: subregistry, parentRegistryAddress: d.ens.ethRegistry, label }));
  }

  const name = `${label}.eth`;
  if ((await resolveAddr(name)) !== me) {
    await mined(
      `${name} records`,
      await setRecords(deployer, {
        name,
        resolverAddress: resolver,
        coins: [{ coin: "ETH", value: me }],
        texts: [
          { key: "url", value: LIVE_URL },
          { key: "description", value: "Nametag: a Uniswap v4 pool whose LP fee is set by the swapping agent's ENS identity and its record, graded in that pool" },
        ],
      }),
    );
  }
  return { label, name, owner: me, resolver, subregistry };
}

// ---------------------------------------------------------------- 4. agents

/** Labels of keys that are not fleet agents (the keeper, the page's faucet, the demo's price mover and anonymous trader). */
const NOT_AGENTS = ["deployer", "keeper", "faucet", "mover", "anon"];

const agentOfAbi = parseAbi(["function agentOf(bytes32 node) view returns ((address account, uint256 agentId, bool enrolled, bool blocked, int32 score, uint32 graded, uint128 allowance0, uint128 pending0))"]);

async function setUpAgent(d: Deployments, parent: { name: string; resolver: Address; subregistry: Address }, label: string) {
  const name = `${label}.${parent.name}`;
  // A blocked agent's name was pruned by the keeper. Writing its records again would undo that, so it is
  // skipped before any key signs anything; its entry in the deployments file stays as it is.
  const hook = d.nametag?.pool?.hook as Address | undefined;
  if (hook && (await publicClient.readContract({ address: hook, abi: agentOfAbi, functionName: "agentOf", args: [namehash(name)] })).blocked) {
    if (!d.nametag?.agents?.[label]) throw new Error(`${name} is blocked in the hook but not in deployments/sepolia.json`);
    console.log(`agent ${name}: blocked in the hook, so its pruned name is left as it is`);
    return null;
  }
  const wallet = walletFor(fleetKey(label));
  const account = wallet.account.address;
  console.log(`agent ${name} -> account ${account}`);
  await nothingPending("deployer", me);
  await nothingPending(`agent ${label}`, account);

  if ((await publicClient.getBalance({ address: account })) < AGENT_GAS_FLOOR) {
    await mined(`send ${AGENT_GAS_TOP_UP} wei of Sepolia ETH for gas`, await deployer.sendTransaction({ to: account, value: AGENT_GAS_TOP_UP }));
  }

  // ERC-8004 entry, registered by the agent's own account, with metadata `ens` = the name (the back-link).
  let agentId = d.nametag?.agents?.[label]?.agentId ? BigInt(d.nametag.agents[label].agentId) : undefined;
  if (agentId !== undefined) {
    const owner = await publicClient.readContract({ address: d.erc8004.identityRegistry, abi: identityRegistryAbi, functionName: "ownerOf", args: [agentId] }).catch(() => zeroAddress);
    if (owner !== account) agentId = undefined;
  }
  if (agentId === undefined) {
    const held = await publicClient.readContract({ address: d.erc8004.identityRegistry, abi: identityRegistryAbi, functionName: "balanceOf", args: [account] });
    if (held !== 0n) {
      // Anyone can transfer an ERC-8004 entry to this account, and an entry carries its record in the
      // hook (a negative score or a block follows its agentId), so never adopt one we did not register.
      throw new Error(
        `${account} already holds ${held} ERC-8004 entr${held === 1n ? "y" : "ies"} not saved for ${label}. ` +
          `If this script registered it (look for its Registered event from ${account}), put its agentId in deployments/sepolia.json ` +
          `(nametag.agents.${label}.agentId) and rerun. If anyone else sent it, do not adopt it: its record in the hook can carry ` +
          `a negative score or a block. Use a new agent label instead.`,
      );
    }
    const card = { type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1", name, description: `Nametag demo agent: ${ROLES[label] ?? "fleet agent"}`, endpoints: [{ name: "ENS", endpoint: name }, { name: "MCP", endpoint: `${LIVE_URL}/mcp` }] };
    const agentURI = `data:application/json;base64,${Buffer.from(JSON.stringify(card)).toString("base64")}`;
    const r = await mined(
      "ERC-8004 register",
      await wallet.writeContract({ address: d.erc8004.identityRegistry, abi: identityRegistryAbi, functionName: "register", args: [agentURI, [{ metadataKey: "ens", metadataValue: stringToHex(name) }]] }),
    );
    const [ev] = parseEventLogs({ abi: identityRegistryAbi, eventName: "Registered", logs: r.logs });
    if (!ev || ev.args.owner !== account) throw new Error("no Registered event for the agent");
    agentId = ev.args.agentId;
    // Save it now: if a later step fails, the rerun must find this entry, not register a second one.
    d.nametag!.agents = { ...(d.nametag!.agents ?? {}), [label]: { name, account, agentId: agentId.toString(), setupBlock: r.blockNumber.toString() } };
    writeDeployments(d);
  }
  console.log(`  ERC-8004 agentId ${agentId}`);

  // The subname, a token in our UserRegistry, owned by the deployer, resolved by our resolver.
  const subOwner = await publicClient.readContract({ address: parent.subregistry, abi: registryAbi, functionName: "getOwner", args: [BigInt(labelhash(label))] }).catch(() => zeroAddress);
  if (subOwner === zeroAddress) {
    const expires = await publicClient.readContract({ address: d.ens.ethRegistry, abi: registryAbi, functionName: "getExpiry", args: [BigInt(labelhash(parent.name.split(".")[0]))] });
    await mined(`create ${name}`, await createSubname(deployer, { registryAddress: parent.subregistry, label, owner: me, subregistryAddress: zeroAddress, resolverAddress: parent.resolver, roleBitmap: SUBNAME_ROLES, expires }));
  }

  const regKey = registrationKey(d.chainId, d.erc8004.identityRegistry, agentId);
  const pool = d.nametag?.pool;
  // SPEC section 4, ENS records: `pool` and `hook` once the hook is deployed; `payment-preference` once ntUSD is.
  const context = JSON.stringify(pool ? { role: label, kind: "demo agent", pool: pool.poolId, hook: pool.hook } : { role: label, kind: "demo agent" });
  const texts = [
    { key: regKey, value: "1" },
    { key: "agent-context", value: context },
    { key: "agent-endpoint[mcp]", value: `${LIVE_URL}/mcp` },
    ...(pool ? [{ key: "payment-preference", value: erc7930(d.chainId, pool.ntUSD) }] : []),
  ];
  const missing = [];
  for (const t of texts) if ((await resolveText(name, t.key)) !== t.value) missing.push(t);
  const addrOk = (await resolveAddr(name)) === account;
  if (missing.length || !addrOk) {
    await mined(`${name} records`, await setRecords(deployer, { name, resolverAddress: parent.resolver, coins: addrOk ? [] : [{ coin: "ETH", value: account }], texts: missing }));
  }

  // Check every link the hook's enroll checks, through the same contracts it reads.
  if ((await resolveAddr(name)) !== account) throw new Error(`${name} does not resolve to ${account}`);
  if ((await resolveText(name, regKey)) !== "1") throw new Error(`${name} lacks ${regKey}`);
  const owner = await publicClient.readContract({ address: d.erc8004.identityRegistry, abi: identityRegistryAbi, functionName: "ownerOf", args: [agentId] });
  if (owner !== account) throw new Error(`agentId ${agentId} is owned by ${owner}`);
  const back = await publicClient.readContract({ address: d.erc8004.identityRegistry, abi: identityRegistryAbi, functionName: "getMetadata", args: [agentId, "ens"] });
  if (back !== stringToHex(name)) throw new Error(`agentId ${agentId} metadata ens is ${back}`);
  console.log(`  ${name} resolves to ${account}; ENSIP-25 and ERC-8004 links both ways: ok`);

  // The block of the last write to this agent; a rerun that wrote nothing keeps the saved one.
  const saved = d.nametag?.agents?.[label]?.setupBlock;
  const setupBlock = lastBlock ? lastBlock.toString() : (saved ?? (await publicClient.getBlockNumber()).toString());
  return { name, account, agentId: agentId.toString(), setupBlock };
}

// ---------------------------------------------------------------- keeper roles

const resolverRolesAbi = parseAbi(["function hasRoles(uint256 resource, uint256 roleBitmap, address account) view returns (bool)"]);

/**
 * The keeper's own key (derived like a fleet key, so the server never holds the deployer key) gets the
 * `setText` role for exactly these keys, through Enhanced Access Control (SPEC section 3, keeper/):
 *  - `nametag.score`, which it mirrors from the hook's `Graded` events
 *  - each fleet agent's ENSIP-25 key and PRUNED_KEYS (`agent-context`, `agent-endpoint[mcp]`), which it
 *    clears to prune a blocked agent's name
 * A setter grant covers that key on every name on our resolver; every name on it is ours.
 */
async function setUpKeeper(d: Deployments, parent: { resolver: Address }, agents: Record<string, { agentId: string }>, opts = { topUp: true }) {
  const keeper = walletFor(fleetKey("keeper")).account.address;
  console.log(`keeper ${keeper}`);
  await nothingPending("deployer", me);
  if (opts.topUp && (await publicClient.getBalance({ address: keeper })) < AGENT_GAS_FLOOR) {
    await mined(`send ${AGENT_GAS_TOP_UP} wei of Sepolia ETH to the keeper for gas`, await deployer.sendTransaction({ to: keeper, value: AGENT_GAS_TOP_UP }));
  }
  const keys = [
    "nametag.score",
    ...PRUNED_KEYS,
    ...Object.values(agents).map((a) => registrationKey(d.chainId, d.erc8004.identityRegistry, BigInt(a.agentId))),
  ];
  for (const key of keys) {
    const has = await publicClient.readContract({ address: parent.resolver, abi: resolverRolesAbi, functionName: "hasRoles", args: [BigInt(keccak256(stringToHex(key))), ROLE_SET_TEXT, keeper] });
    if (has) continue;
    await mined(`grant the keeper setText for ${key}`, await grantResolverRoles(deployer, { resolverAddress: parent.resolver, targetAccount: keeper, scope: "setter", setter: { kind: "text", key } }));
    const now = () => publicClient.readContract({ address: parent.resolver, abi: resolverRolesAbi, functionName: "hasRoles", args: [BigInt(keccak256(stringToHex(key))), ROLE_SET_TEXT, keeper] });
    if (!(await readsBack(async () => String(await now()), "true"))) throw new Error(`keeper still lacks setText for ${key}`);
  }
  console.log(`  keeper holds setText for ${keys.length} keys: ok`);
  return { account: keeper };
}

// ---------------------------------------------------------------- the page's wallet

const registryRolesAbi = parseAbi([
  "function grantRootRoles(uint256 roleBitmap, address account) returns (bool)",
  "function hasRoles(uint256 resource, uint256 roleBitmap, address account) view returns (bool)",
]);
/** UserRegistry role to `register` a label that is not taken, held on the registry's root resource (0). */
const ROLE_REGISTRAR = 1n << 0n;

/**
 * The faucet wallet, the page's one service wallet, gets `ROLE_REGISTRAR` on our UserRegistry and nothing
 * else, so the page's server can register visitor names without the deployer key (ADR-0006). `register`
 * refuses a label that is taken, so the wallet cannot take over a fleet name (test/fork/VisitorClaimFork.t.sol).
 */
async function setUpPageWallet(d: Deployments, parent: { subregistry: Address }) {
  const wallet = d.nametag?.accounts?.faucet;
  if (!wallet) throw new Error("no faucet account in deployments/sepolia.json; npm run fleet:fund provisions it");
  const has = () => publicClient.readContract({ address: parent.subregistry, abi: registryRolesAbi, functionName: "hasRoles", args: [0n, ROLE_REGISTRAR, wallet] });
  if (!(await has())) {
    await nothingPending("deployer", me);
    await mined(
      "grant the page's wallet ROLE_REGISTRAR on our UserRegistry",
      await deployer.writeContract({ address: parent.subregistry, abi: registryRolesAbi, functionName: "grantRootRoles", args: [ROLE_REGISTRAR, wallet] }),
    );
    if (!(await readsBack(async () => String(await has()), "true"))) throw new Error("the page's wallet still lacks ROLE_REGISTRAR");
  }
  console.log(`  page wallet ${wallet} holds ROLE_REGISTRAR on ${parent.subregistry}: ok`);
}

// ---------------------------------------------------------------- main

/**
 * `npm run ens:setup -- --keeper` runs step 5 alone: it grants the keeper any setter role it still lacks, with
 * no gas top-up, and touches nothing else. Signs with the deployer key only. Steps 1 to 4 would rewrite a
 * pruned agent's records, so this is how a new pruned key is granted after the fleet is set up.
 */
async function keeperOnly() {
  holdKey("deployer");
  const d = readDeployments();
  if ((await publicClient.getChainId()) !== d.chainId) throw new Error("RPC is not Sepolia");
  const resolver = d.nametag?.parent?.resolver;
  if (!resolver || !d.nametag?.keeper) throw new Error("run the full setup first");
  // Check the address before granting anything: a different key here would get roles on every name.
  if (walletFor(fleetKey("keeper")).account.address !== d.nametag.keeper.account) {
    throw new Error("the keeper key here does not match deployments/sepolia.json; nothing was granted");
  }
  console.log(`deployer ${me}`);
  await nothingPending("deployer", me);
  await setUpKeeper(d, { resolver }, d.nametag.agents ?? {}, { topUp: false });
  console.log("done");
}

async function main() {
  // `npm run ens:setup --keeper` (no `--`) would hand npm the flag and run the full setup: refuse it.
  if (process.env.npm_config_keeper !== undefined) throw new Error("use `npm run ens:setup -- --keeper` (with the --)");
  const args = process.argv.slice(2);
  const flags = args.filter((a) => a.startsWith("-"));
  if (flags.some((f) => f !== "--keeper")) throw new Error(`unknown option ${flags.find((f) => f !== "--keeper")}`);
  if (flags.length) {
    if (args.length !== 1) throw new Error("--keeper takes no other arguments");
    return keeperOnly();
  }
  const labels = args.length ? args : ["steady"];
  // These keys are not fleet agents. Setting one up as an agent would sign with it from this machine while the
  // server uses it (two writers on one nonce sequence) and give the keeper a setter role for its ENSIP-25 key.
  for (const l of labels) {
    if (NOT_AGENTS.includes(l) || !/^[a-z0-9][a-z0-9-]*$/.test(l)) throw new Error(`${l} is not a fleet agent label`);
  }
  // It signs with the deployer key and, once each, with each agent's key (its ERC-8004 entry).
  for (const l of ["deployer", ...labels]) holdKey(l);
  const d = readDeployments();
  if ((await publicClient.getChainId()) !== d.chainId) throw new Error("RPC is not Sepolia");
  console.log(`deployer ${me}`);
  await nothingPending("deployer", me);

  const label = d.nametag?.parent?.label ?? (await chooseParent(d));
  if (label !== PARENT_LABELS[0]) console.log(`NOTE: parent is ${label}.eth, a fallback; record it in an ADR`);
  console.log(`parent ${label}.eth`);
  await registerParent(d, label);
  const parent = await setUpParent(d, label);
  d.nametag = { ...(d.nametag ?? {}), parent };
  writeDeployments(d);

  for (const agentLabel of labels) {
    const agent = await setUpAgent(d, parent, agentLabel);
    if (!agent) continue;
    d.nametag.agents = { ...(d.nametag.agents ?? {}), [agentLabel]: agent };
    writeDeployments(d);
  }
  d.nametag.keeper = await setUpKeeper(d, parent, d.nametag.agents ?? {});
  writeDeployments(d);
  await setUpPageWallet(d, parent);
  console.log("done; deployments/sepolia.json updated");
}

main().catch((err) => {
  console.error(redact(err));
  process.exit(1);
});
