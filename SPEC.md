# Nametag: specification

Version 0.3 (draft for review), 2026-12-03. The source of truth for the protocol, data layouts and interfaces. Change it in the same commit as the code it changes.

Nametag is a Uniswap v4 hook that prices every swap by who is swapping. The swapper's identity is an ENSv2 agent name linked both ways to an ERC-8004 registry entry. Its record is graded by the pool itself: did the agent's past trades profit at the LPs' expense? Unknown flow pays the most. Agents with a clean record pay the least. Agents whose record falls below a floor are refused.

This is not a pass/fail gate. The identity and its graded record set a price, and the price is what LPs earn.

Addresses, chain ids and versions referenced here live in `docs/FACTS.md`; this file never hardcodes them.

**Changes in v0.3** (the event's submission rules, 2026-12-03):
- The live page gets a no-wallet path: demo swap buttons, a dry-run refusal check and the read-only feed. It is never cut (section 3).
- The demo video is 3:30–3:50 at 1080p, voice only, no music (section 7).

**Changes from v0.1** (after a hostile review, 2026-12-03):
- Identity binds to the account that actually submits the swap, instead of a signed intent.
- The hook is bound to one pool.
- Grading uses block-open prices over a window, never the live price, and compares against the execution price.
- Blocks are permanent and survive the swap that causes them.
- The TRUSTED allowance counts pending trades and is clawed back on toxic grades.
- The fleet regrows from its best agent.
- Visitors can claim a subname.
- Scope is cut (section 3, "Cut").

## 1. The core loop

Every swap through the Nametag pool runs the same steps:

1. **Snapshot.** In `beforeSwap`, if this is the first touch of the pool in this block, the hook records the pool price as this block's open price.
2. **Identify.** The swap's `hookData` names an ENS node, or nothing. The identity applies only if the node is enrolled and the account submitting the swap is the account the node is enrolled to (section 4, "Who is swapping").
3. **Refuse.** If the identity applies and the agent is blocked, `beforeSwap` reverts `AgentBlocked(node)`. A blocked record still applies after its node is unenrolled (for example by `refresh`), so the blocked account is refused rather than priced `ANON`.
4. **Grade.** The hook grades up to `K` queued agent trades whose grading window has closed, using recorded block-open prices only (section 4, markout rule).
5. **Price.** The hook returns the swapper's tier fee with `OVERRIDE_FEE_FLAG`. If this swap's own grading has just blocked the swapper, the swap is priced `ANON` rather than reverted, so the block is not undone. A trade whose estimated amount0 is below `minAmount0` is also priced `ANON`: it is too small to grade, so it gets no identity discount.
6. **Queue.** In `afterSwap`, if the swap was priced at an identity tier and the trade actually moved at least `minAmount0` of token0, the hook queues the trade with its actual token0 and token1 amounts and its block's snapshot index.
7. **Pay LPs.** The LP fee accrues to the pool's liquidity providers through the PoolManager's fee growth.

> The Uniswap v4 hook's fee, set from the swapper's ENS agent identity and its pool-graded record, moves money from unverified or toxic flow to the pool's LPs, and reverts swaps from blocked agents.

The third party is **the LPs**: they earn the fee difference and are protected from flow that has hurt them before. A second group relies on the output: **agents and routers choosing where to trade**. They read an agent's grade from its ENS name.

Loop (each arrow carries a value, not just a call):

```
agent --(ENS name + ERC-8004 entry, two-way linked)--> enroll(): one-time on-chain check --(cached identity)--> NametagHook
agent --(swap, hookData = node; submitted by the agent's own account)--> PoolManager --beforeSwap--> NametagHook
NametagHook --(fee tier | revert AgentBlocked)--> swap --(LP fee)--> pool LPs
later block-open prices --(markout vs execution price, after a W-block window)--> agent score + allowance in hook storage
hook events --(Graded / AgentBlocked)--> keeper --(EAC-delegated setText "nametag.score")--> agent's ENS record (mirror)
keeper --(AgentBlocked, fleet agent)--> prune that subname; activate a new agent cloned from the best-graded fleet agent; the runner enrolls it from the clone's own account
```

## 2. The refusal path

| Case | What the system does | How the demo shows it |
|---|---|---|
| A blocked agent swaps with its identity | `beforeSwap` reverts `AgentBlocked(bytes32 node)`. No swap, no fee | The reverted transaction on the Sepolia explorer, decoded |
| Grading pushes an agent's score to `FLOOR` or below | The node, account and agentId are marked blocked **permanently** (never cleared); `AgentBlocked(node)` is emitted | The `AgentBlocked` event; the agent's `nametag.score` in the ENS app |
| That grading happens inside the blocked agent's own swap | That one swap is priced `ANON` (1.00%), not reverted, so the block persists | The feed shows the swap at 1.00% and the block event in the same transaction |
| `enroll()` for a blocked node, account or agentId | Reverts `PreviouslyBlocked()`. A blocked agent cannot re-enroll the same name, address or ERC-8004 entry | A visitor trying to re-enroll the pruned name |
| `enroll()` where the name does not resolve to the caller-supplied account, the ENSIP-25 record is empty, the ERC-8004 entry is not owned by that account, or its `ens` metadata does not name the ENS name back | Reverts `NameNotResolved()`, `RegistryLinkMissing()`, `AgentNotOwned()` or `BackLinkMissing()` | A visitor enrolling an unlinked name |
| `hookData` names a node but the submitting account is not that node's account | **Not a revert.** Priced `ANON`; nothing about that node changes | A copied identity buys nothing |
| `initialize` on any pool other than the one the hook was deployed for | Reverts `WrongPool()` | Unit test |

Honest limit: a blocked agent can still trade from a fresh address with no identity, paying the `ANON` fee. The block refuses the identity (name, address and ERC-8004 entry), not every possible address. LPs still earn the highest fee from it.

## 3. Components and interfaces

### Languages (ADR-0001)

| Component | Language and toolchain |
|---|---|
| `NametagHook`, `TestToken`, the simulation | Solidity, Foundry (versions pinned in docs/FACTS.md) |
| `ens/`, `keeper/`, `agents/` (agent runner) | TypeScript on Node, viem, `@ensdomains/ensjs` |
| `web/` page, its server (demo swaps, subname claims) and the MCP endpoint | TypeScript: Vite and React in the browser, Node on the server |

No Rust or Go: no component has a measurable budget that TypeScript misses (ADR-0001).

### Contracts (Foundry, solc and EVM version as pinned by the Uniswap v4 template; see docs/FACTS.md)

**`NametagHook`** (extends the v4 `BaseHook`)
- **Permissions:** `beforeInitialize`, `beforeSwap`, `afterSwap`. The address is mined with `HookMiner` and deployed through the CREATE2 deployer proxy.
- **Bound to one pool.** The constructor fixes `currency0`, `currency1` and `tickSpacing`. `beforeInitialize` reverts `WrongPool()` unless:
  - the key matches those three
  - `fee == DYNAMIC_FEE_FLAG`
  - no pool has been initialised with this hook yet

  All agent state therefore belongs to that one pool, so a record cannot be farmed in a junk pool.
- **Constructor:** `(IPoolManager manager, Currency currency0, Currency currency1, int24 tickSpacing, IUniversalResolver ensResolver, IERC8004Identity identityRegistry, bytes registryInterop, address[] routers, Params p)`.
  - `routers` is an immutable allowlist of routers that implement `msgSender()` (the Sepolia Universal Router deployments in docs/FACTS.md).
  - `Params` holds `feeAnon`, `feeBase`, `feeTrusted`, `W`, `thetaBps`, `K`, `M`, `GOOD`, `FLOOR`, `REWARD`, `PENALTY`, `scoreMax`, `C`, `R` and `minAmount0`.
  - Everything is **immutable**: no owner, no setters.
- **`enroll(bytes dnsName, address account, uint256 agentId) returns (bytes32 node)`** can only be called by `account` itself (`NotTheAccount()`), and is idempotent. It and `refresh` are the **only** functions that make ENS or ERC-8004 external calls, and neither is reachable from a swap callback: the transient lock makes them revert `Locked()`, and while they run no swap, `grade` or `checkpoint` can start. `dnsName` is DNS-encoded; a malformed name reverts `NameNotResolved()`. Checks, in order:
  1. node, account and agentId are not blocked (`PreviouslyBlocked()`); checked again after the external calls
  2. the name resolves on chain to `account` (Universal Resolver `addr`), else `NameNotResolved()`
  3. the text record `agent-registration[<registryInterop>][<agentId>]` is non-empty (ENSIP-25), else `RegistryLinkMissing()`. `<registryInterop>` is written as lowercase hex with `0x`
  4. `identityRegistry.ownerOf(agentId) == account`, else `AgentNotOwned()`
  5. the ERC-8004 metadata key `ens` for `agentId` equals the name as a dotted UTF-8 string (for example `steady.nametag.eth`), which makes the link two-way, else `BackLinkMissing()`

  **Only the account enrolls itself.** `enroll` reverts `NotTheAccount()` unless `msg.sender == account`, before any other check. Every link can be set up without the account's consent: an ERC-8004 entry can be transferred to any account with its `ens` metadata intact, and a name's owner can point it at any account. So without this check, anyone could enroll an account under a name they control, or move it off its node, and then pass that name's bad score or block on to the account (the module 2 review, ADR-0003).
  **Neither a caller nor a resolver can decide a `refresh`.** Anyone can call it, and any name owner can run their own resolver.
  - Each lookup is a static call given exactly `LOOKUP_GAS` (400,000) and no more. A real lookup costs about 70-90k. So a resolver cannot burn the gas the rest of `refresh` needs.
  - `refresh` reverts `OutOfGas()` unless it starts with at least `REFRESH_MIN_GAS` (2,000,000) gas left: enough for four full lookups and the unenrolment after them. So the outcome cannot depend on the gas the caller sends. A caller cannot starve a lookup, even one call below the Universal Resolver, where the hook cannot see the out-of-gas.
  - The hook copies an answer only if it is at most `MAX_ANSWER` (1,024) bytes, and decodes it by hand. A failed call, a longer answer or a malformed one is a failed check, never a revert. So a resolver cannot make `refresh` revert to keep a stale enrolment alive: not with a huge revert reason or return value, and not by burning its gas.
  - A resolver that needs more than `LOOKUP_GAS` always fails the check. A name owner who picks such a resolver cannot enroll.

  Each node, account and agentId has at most one enrolled record: enrolling another unenrolls the old one (`nodeOf[account]` gives an account's node). Re-enrolling the same node with the same account and agentId keeps its record; any other combination starts a new record.
  - **A bad record follows each part of the identity.** The record enrolled starts at the lowest of its own score and the scores of the latest records for its node, its account and its agentId; a positive score is not carried over. So changing the agentId, the account or the node does not reset a negative score. Since each part has one enrolled record, the latest record is the only one that can still be graded. If any of those latest records is blocked through any of its parts, enrolling reverts `PreviouslyBlocked()`.
  - **No moving with trades queued.** Enrolling into a different record than those latest records reverts `TradesPending()` while any of them has trades queued (`pending0 > 0`), so no grade can land on a record the agent has left. The wait is at most one window plus grading.
  - **Measured 2026-12-03 (docs/FACTS.md):** `UniversalResolverV2.resolve` answers `addr` for an ENSv2 name with an on-chain resolver by plain `eth_call`, with no CCIP-Read, for about 90k gas including the 21k base. Names whose resolver needs CCIP-Read cannot enroll.
- **`refresh(bytes32 node)`** is permissionless (and `Locked()` inside a swap). It needs a gas limit of a bit over `REFRESH_MIN_GAS`, though it uses far less. It re-runs checks 2–5 with the stored name. On failure it unenrolls the node (`Unenrolled`). Blocked state is untouched.
- **`checkpoint()`** is permissionless (and `Locked()` inside a swap). It records the current block's open price if no swap has yet, then grades up to `K` entries, like a swap. The keeper calls it each block during the demo, so windows close and get graded even when nobody trades.
- **`grade(uint256 max)`** is permissionless (and `Locked()` inside a swap). It grades up to `max` entries whose window has closed. It uses only recorded block-open prices, so calling it at a chosen moment changes nothing.
- **Views:**
  - `agentOf(bytes32 node)`
  - `quote(bytes32 node, uint256 amount0) returns (Tier, uint24 fee)`: a blocked node quotes `(BLOCKED, 0)`, even after it is unenrolled
  - `allowanceOf(bytes32 node)`
  - `pendingCount()`
  - `snapshotAt(uint256 i)`
- **Events:**
  - `Enrolled(bytes32 indexed node, address indexed account, uint256 agentId)`
  - `Unenrolled(bytes32 indexed node)`
  - `SwapPriced(bytes32 indexed node, uint8 tier, uint24 fee, uint128 amount0)`, where `node == 0` means anon
  - `Graded(bytes32 indexed node, bool toxic, int32 score, uint32 graded, uint128 allowance)`
  - `GradeExpired(bytes32 indexed node)`
  - `AgentBlocked(bytes32 indexed node)`
- **Errors:** `AgentBlocked(bytes32 node)`, `WrongPool()`, `Locked()`, `PreviouslyBlocked()`, `TradesPending()`, `NameNotResolved()`, `RegistryLinkMissing()`, `AgentNotOwned()`, `BackLinkMissing()`, `NotTheAccount()`, `OutOfGas()`. `AgentBlocked` is declared in a `NametagErrors` library, because Solidity forbids an error and an event with the same name in one contract; its selector and ABI entry are unchanged. `InvalidParams()` rejects constructor parameters that would break grading or pricing: `R < W + 2`, `C == 0`, `minAmount0 == 0`, `W` or `K` out of range, `thetaBps >= 10000`, a non-negative `FLOOR`, a non-positive `REWARD` or `PENALTY`, `GOOD` not in `(FLOOR, scoreMax]`, a `feeAnon` of 100% or more (which breaks exact-output swaps), or fees out of order (`feeTrusted <= feeBase <= feeAnon` is required).

**`TestToken`** (two instances, both labelled stand-ins)
- ntUSD (6 decimals) and ntETH (18 decimals). OpenZeppelin ERC-20 with a public `mint(address to)` that sends a fixed faucet amount. Each address can claim at most once per 24 hours.
- The constructor mints a fixed initial supply to the deployer, for the project's seeded LP position (a labelled stand-in, section 6). Reverts `TooSoon(uint256 nextAt)` on a second claim within 24 hours.

### Off-chain (TypeScript, Node, viem; `@ensdomains/ensjs` 5.4.0 for ENSv2 writes, per docs/notes/ens-agents.md)

- **`ens/`** sets up identities:
  - Registers the parent `.eth` name on Sepolia ENSv2: commit-reveal through the ETHRegistrar, fee paid in the registrar's MockUSDC (free to mint).
  - Deploys **one** PermissionedResolver instance for the parent and the fleet's names. We own every name on it, so a resolver-wide setter grant is safe. A visitor's name gets a resolver of its own (ADR-0006).
  - Sets a UserRegistry as the parent's subregistry, so each subname is a real token in it, owned by the deployer (ADR-0003).
  - Creates fleet subnames and sets their records (section 4). Grants the faucet wallet `ROLE_REGISTRAR` on our UserRegistry, so the page's server can register visitor labels that are not taken (ADR-0006).
  - Each fleet agent's key is derived from the deployer key: `keccak256(deployerKey ‖ "nametag/agent/<label>")`. `.env` holds one secret, and each agent still has its own account and nonce sequence.
  - Each fleet agent registers itself in the ERC-8004 Identity Registry from its own account (`register(agentURI, metadata)`, `agentURI` a `data:` URI holding the registration card, metadata `ens` = the name).
  - `npm run ens:setup [label]` does all of this. It is idempotent: it skips each step already done on chain, checks every link at the end, and writes the results to the deployments file.
  - Grants the keeper setter roles (Enhanced Access Control) for exactly the text keys it writes: `nametag.score`, `agent-context`, `agent-endpoint[mcp]` and each fleet agent's ENSIP-25 key. `npm run ens:setup -- --keeper` runs only this step, so a key added later is granted without rewriting a pruned agent's records. The full setup skips a blocked agent and leaves its pruned name as it is, and refuses the labels of keys that are not fleet agents (`keeper`, `faucet`, `mover`, `anon`).
  - ERC-7930 interoperable addresses (for ENSIP-25 and ENSIP-31) are encoded by our own small function, tested against the ENSIP-25 mainnet example.
- **`keeper/`** (one process, one key):
  - calls `checkpoint()` once per block while trades are queued; it records the block-open price and grades the trades whose window has closed
  - on `Graded`, writes `nametag.score = "<score>/<graded>"` to the agent's record, on the name's own resolver: ours for a fleet name, the visitor's for a visitor name (whose resolver grants the keeper `setText`)
  - on `AgentBlocked` for a fleet agent:
    - prunes the subname: clears its ENSIP-25 record, `agent-context` and `agent-endpoint[mcp]`, then calls `refresh` (with at least `REFRESH_MIN_GAS`), which unenrolls it. The block stays: a blocked record still refuses its own account. The subname and its `addr` stay; the keeper has no role to remove them. On start the keeper re-checks every blocked fleet name and finishes any prune left incomplete
    - spawns a new fleet agent **cloned from the best-graded fleet agent's strategy** (for example `steady-2`). It has a fresh account, ERC-8004 entry, subname and records, provisioned ahead by `ens:setup`, so the server never needs the deployer key. Only an account can enroll itself, so the agent runner, which holds the clone's key, calls `enroll` from the clone's own account and starts it trading
    - the server holds only the keeper's key and the fleet keys, never the deployer key. Any role the keeper needs, such as the score setter or pruning a subname, is granted to the keeper's own key through Enhanced Access Control: `setText` for `nametag.score`, `agent-context`, `agent-endpoint[mcp]` and each fleet agent's ENSIP-25 key on our resolver, and `setText` at the root of each visitor's own resolver, which the page grants when it creates it (ADR-0006); nothing else
  - it reads records through the Universal Resolver (an ENSv2 PermissionedResolver answers only `resolve(name, data)`), and survives RPC errors: every write is idempotent and is retried

    The fleet prunes the weak and regrows from the strong. It never re-spawns the blocked strategy under a new name.
- **`agents/`** are scripted actors. Each has its own key and nonce sequence, plus a per-day swap count and notional cap in code. All swap from their own EOA (the identity binds the submitting account).
  - `steady`: enrolled; small two-sided rebalancing trades (benign flow)
  - `sniper`: enrolled; trades in the direction of `mover`'s next trade, one block before it (informed flow)
  - `mover`: a labelled stand-in for an informed price move; swaps without identity, in large size, on a schedule
  - `anon`: no identity; random small trades
- **`web/`** is the live page (Vite, React, viem). It reads Sepolia live and has no hardcoded agent values:
  - **Name lookup:** any ENS name, showing its records, enrollment, tier, score, allowance and a fee quote for a given size.
  - **Feed:** recent `SwapPriced`, `Graded` and `AgentBlocked` events, plus LP fees earned from pool fee growth.
  - **No-wallet path.** The event requires a live deployment that anyone with the link can use, so a visitor with no wallet, no Sepolia ETH and no ENS name must still see the core loop work:
    - the feed and name lookup are read-only and need no wallet;
    - **demo swap buttons** ("swap as `steady`", "swap anonymously"): the web server asks the agent runner to send one real swap as that fleet agent. The runner is the only process that holds each fleet key and its nonce sequence, so demo swaps never race the scripted ones. The page shows the transaction, the fee tier charged and the LP fee earned. These are real swaps, graded like any other;
    - **refusal check:** a dry-run call (`eth_call`, no transaction) of a swap by a blocked fleet agent returns `AgentBlocked`, next to the link to the recorded revert transaction from the demo run;
    - limits in code: a global per-day cap on demo swaps, plus a per-IP rate limit. When the demo wallets run low, the buttons say so and the feed still shows past swaps.
    - the button never becomes a way to get `steady` blocked: anyone can make its trade grade toxic by moving the price the same way inside the window (section 5), so the server stops trading an identity agent (`steady`, and the clone `steady-2`) while this trade and every one still waiting to be graded, all graded toxic, would take its score to `FLOOR`. The button says why.
  - **Visitor actions** from their own wallet:
    - claim test tokens
    - swap anonymously
    - **claim a subname** (ADR-0006):
      1. the server, from the faucet wallet, deploys a PermissionedResolver for this visitor through the ENSv2 VerifiableFactory. Its `initialize` grants the visitor every role except upgrade and the admin of upgrade (so nobody can change the resolver's code), grants `setText` to the keeper, and seeds `addr` = the visitor, `agent-context`, `agent-endpoint[mcp]` and `payment-preference`
      2. the server registers `<label>.<parent>.eth` in our UserRegistry, owned by the visitor, with that resolver
      3. the visitor registers in ERC-8004 with `ens` metadata, from their own wallet
      4. the visitor writes the ENSIP-25 record on their own resolver
      5. the visitor calls `enroll` and swaps with their identity

    The visitor's wallet signs the claim first (`personal_sign` over the name, the address, the chain and an expiry ten minutes out), so nobody can claim for an address that is not theirs. The server rate-limits subname claims per address (one per 30 days), per IP and per day, runs one claim per label at a time, reserves our own labels, and stops below the faucet's gas floor. A claim that sent nothing gives its limits back.
  - **MCP endpoint** `/mcp` (Streamable HTTP) with `get_agent(name)` and `quote_fee(name, amount0)`. Each agent's `agent-endpoint[mcp]` points here.
  - **Hosting:** the founder's existing server, at no new cost. The demo swaps, subname claims and MCP endpoint need a server process. A free static tier can serve the read-only view as a fallback.

### Partner features used (exact, versions in docs/FACTS.md)

- **Uniswap v4:**
  - v4-core `IHooks` `beforeSwap` dynamic LP fee override: pool initialised with `LPFeeLibrary.DYNAMIC_FEE_FLAG`, fee returned with `OVERRIDE_FEE_FLAG`
  - `afterSwap` `BalanceDelta` for execution amounts; `beforeInitialize`; `StateLibrary.getSlot0` for the block-open price
  - v4-periphery `BaseHook`, `HookMiner`, `IMsgSender.msgSender()` on allowlisted routers
  - PositionManager for liquidity
  - **Routers:** our agents swap through PoolSwapTest (identity by `tx.origin`, since PoolSwapTest has no `msgSender()`, verified on chain) or a Universal Router deployment. docs/FACTS.md lists three Sepolia deployments and none is marked current; module 3 picks one and records it.
- **ENSv2 on Sepolia:**
  - ETHRegistrar (commit-reveal); a PermissionedResolver; Enhanced Access Control (`grantSetterRoles` for one text key)
  - the Universal Resolver for on-chain `addr` and `text` reads in `enroll`
  - ENSIP-25, ENSIP-26 and ENSIP-31 records; subnames under one parent
- **ERC-8004:** Identity Registry on Sepolia (`register`, `setMetadata`, `getMetadata`, `ownerOf`).

### Partner deliverables

- `FEEDBACK.md`: Uniswap developer feedback, built from docs/notes/friction.md. Its link goes into Uniswap's developer feedback form at submission.
- README section "Where the integrations live": permalinks to the exact hook lines (fee override, msgSender binding, grading, enroll's ENS and ERC-8004 calls) and to the ENS setup scripts.
- `docs/UNISWAP.md` and `docs/ENS.md`: per-partner evidence pages with transactions and permalinks, written at proof time.

### Cut

Already out: MCP `build_swap_intent`, ERC-8004 Reputation Registry feedback, and the attested enrollment fallback (on-chain resolution was measured as working).

Never cut: the no-wallet path on the live page (demo swap buttons, refusal check, read-only feed). The event only judges projects with a live link that anyone can use. This replaces v0.2's cut "swap now" button.

Next to cut, in this order, if time runs short:
1. Visitor subname claim (fall back to visitor anon swaps from their own wallet)
2. Simulation shrinks from ~1,000 to ~200 swaps

## 4. Data layouts

### Who is swapping

```
hookData = abi.encode(bytes32 node)          // empty hookData = anon
submitter = isRouter[sender] ? IMsgSender(sender).msgSender() : tx.origin
identity applies  <=>  (agents[node].enrolled || blocked(agents[node])) && agents[node].account == submitter
```

- `sender` is the `beforeSwap` argument (the contract that called `PoolManager.swap`). `isRouter` is the constructor allowlist. `msgSender()` is a view call to a contract on that immutable allowlist, which follows Uniswap's documented pattern with the access control its sample omits.
- **Why bind the submitter rather than sign an intent:** a signed intent can be copied from the mempool and submitted at a bad moment, so the toxic grade lands on the agent. Binding the submitter means only the agent's own transactions carry its identity. A copied `hookData` prices as `ANON` and changes nothing about the node.
- `tx.origin` is used only when the router is not on the allowlist, which covers our EOA agents through PoolSwapTest. A smart-account agent must use an allowlisted router.

### Storage

```
struct Agent {                 // index i in agents[]; nodeToIdx[node] = i + 1
    bytes32 node;
    address account;           // what the ENS name resolved to at enroll time
    uint256 agentId;           // ERC-8004 identity
    bool    enrolled;
    int32   score;             // clamped to [FLOOR, scoreMax]
    uint32  graded;            // trades graded so far
    uint128 allowance0;        // TRUSTED allowance, token0 base units (earned benign volume / C, less clawbacks)
    uint128 pending0;          // token0 amount of this agent's trades still queued
    bytes   dnsName;           // for refresh()
}
mapping(bytes32 => bool) blockedNode;  mapping(address => bool) blockedAccount;  mapping(uint256 => bool) blockedAgentId;   // never cleared
mapping(address => bytes32) nodeOf;

struct Pending { uint32 agentIdx; bool zeroForOne; uint64 snapIdx; uint128 amount0; }      // slot 1 (29 bytes)
mapping(uint256 => Pending) queue; mapping(uint256 => uint128) queueAmount1;                  // slot 2
uint256 head; uint256 tail;                                                                   // FIFO

struct Snap { uint64 blockNumber; uint160 sqrtPriceX96; }   // one slot
Snap[R] snaps; uint256 snapCount;                           // ring buffer of block-open prices
```

`snapIdx` is the index of the snapshot of the trade's own block (`snapCount - 1` in `afterSwap`, since `beforeSwap` has just recorded it). The trade's block number is read from that snapshot, the window starts at the next one, and the entry has expired exactly when `snapCount - snapIdx > R`.

`amount0` and `amount1` are the absolute values of `delta.amount0()` and `delta.amount1()` in `afterSwap`. They are the token0 and token1 base units actually traded, fees included. This holds for both directions and for exact-in and exact-out swaps.

### Markout rule (grading)

Only trades of at least `minAmount0` token0 are queued (section 1, step 6). A queued trade from block `b` has these **window prices**:
- every block-open price recorded in blocks `b+1 … b+W`
- the first block-open price recorded after block `b+W`, which is the window's closing price, since only swaps move the price and every swap records its block's open first

The trade can be graded once that closing price exists.

- **Execution price:** `X = amount1 / amount0` (token1 per token0, fees included). The pool price is `P = sqrtPriceX96² / 2¹⁹²`. Compare with `FullMath.mulDiv` to avoid overflow and rounding loss.
- **`zeroForOne`** (sold token0): **toxic** if any window price `P < X × (10000 − thetaBps) / 10000`. The price fell well below what the agent sold at, after fees.
- **`oneForZero`** (bought token0): **toxic** if any window price `P > X × (10000 + thetaBps) / 10000`.
- **Toxic:** `score -= PENALTY`, `allowance0 -= min(allowance0, C × amount0)`.
- **Benign:** `score += REWARD`, `allowance0 += amount0 / C`.
- **Both:** `graded += 1`, `pending0 -= amount0`, the score is clamped to `[FLOOR, scoreMax]`, and `Graded` is emitted.
- If `score <= FLOOR`: mark the node, account and agentId blocked, and emit `AgentBlocked`.
- Queued trades of an agent that is already blocked are dropped without grading: `pending0 -= amount0`, and the record stays as it was when the block happened.
- If the window's snapshots have been overwritten in the ring buffer (grading lagged by more than `R` touched blocks), the entry is dropped ungraded: `GradeExpired`, `pending0 -= amount0`, and `allowance0 -= min(allowance0, C × amount0)`, the same clawback as a toxic grade, with no score change. So flooding the queue to let a toxic trade expire still costs the agent its TRUSTED allowance. With `K` per swap and per `checkpoint`, and the public `grade`, this should not happen in practice, and the tests cover it.

Why this resists manipulation:
- Prices come only from block openings. Moving the price, grading and moving it back inside one transaction changes nothing.
- The window means an agent cannot pick the grading moment to dodge a move it knows is coming within `W` blocks.
- Comparing against the execution price catches arbitrage that moves the pool to the fair price: that trade's execution price is worse than where the pool ends up.

### Tiers (LP fee in hundredths of a bip: 1,000,000 = 100%)

| Tier | Condition | Starting fee |
|---|---|---|
| `ANON` | no identity applies (no or unenrolled node, wrong submitter), the swapper was blocked by this swap's own grading, or this swap's amount0 `< minAmount0` | 10,000 (1.00%) |
| `PROBATION` | identity applies, `graded < M` | 3,000 (0.30%) |
| `VERIFIED` | identity applies, `graded >= M`, not `TRUSTED` | 3,000 (0.30%) |
| `TRUSTED` | identity applies, `graded >= M`, `score >= GOOD`, and `pending0 + this swap's amount0 <= allowance0` | 500 (0.05%) |
| `BLOCKED` | identity applies and the node is blocked | revert `AgentBlocked` |

For `TRUSTED`, the swap's `amount0` is estimated in `beforeSwap` from `amountSpecified`: exact. For exact-input `oneForZero` and exact-output `zeroForOne`, it is converted at the block-open price. `afterSwap` queues the actual amount.

**Parameters, as deployed on Sepolia.** Module 5's simulation measures them; it does not retune them, because a new parameter set means a new hook and pool (ADR-0004, ADR-0007):

| Parameter | Value | Reasoning |
|---|---|---|
| `W` | 5 blocks | About one minute on Sepolia |
| `thetaBps` | 30 | Above the 0.30% base fee |
| `K` | 3 | |
| `M` | 5 | |
| `GOOD` | 5 | |
| `scoreMax` | 7 | `GOOD + PENALTY − 1`: one toxic grade drops an agent out of `TRUSTED` |
| `FLOOR` | −6 | |
| `REWARD` | 1 | |
| `PENALTY` | 3 | An honest agent drifts upward only if its false-toxic rate stays under 25%; the simulation measures that rate at the deployed θ and W |
| `C` | 10 | Building `TRUSTED` allowance by wash trading at the trusted fee costs `C × 0.05% = 0.5%` of the allowance, more than the `0.25%` saved on the trade it unlocks |
| `R` | 64 | Snapshots |
| `minAmount0` | about 1 USD of token0, in its base units (tests: `1e15` of an 18-decimal token) | Trades below it are never graded, so they are priced `ANON`. Rounding gives a dust trade an execution price far from the pool's, so it would always grade benign and could farm the score; and an ungraded trade at an identity fee would let toxic flow split into dust escape grading (module 1 reviews) |

The values deployed are recorded in docs/FACTS.md and the README.

### ENS records (fleet and visitor subnames; keys from docs/notes/ens-agents.md)

Fleet names live on our shared resolver. A visitor's name has its own resolver, where the visitor holds every role and writes the ENSIP-25 record; the server seeds the other records when it creates that resolver (ADR-0006).

| Key | Value |
|---|---|
| `addr` (ETH) | agent account |
| `agent-registration[<ERC-7930 address of the Sepolia ERC-8004 Identity Registry>][<agentId>]` | `"1"` |
| `agent-context` | one-line JSON: `{"role":"steady","kind":"demo agent","pool":"<poolId>","hook":"<address>"}`; `pool` and `hook` are added once the hook is deployed (module 3); visitors get `"role":"visitor"` |
| `agent-endpoint[mcp]` | the live page's `/mcp` URL |
| `payment-preference` | ERC-7930 address of ntUSD on Sepolia, set once ntUSD is deployed (module 3) |
| `nametag.score` | `"<score>/<graded>"`, written by the keeper (EAC setter role). On a visitor's own resolver the visitor can write it too, so there it is self-attested: read the hook's `agentOf` |

## 5. Trust assumptions and limits

- **No admin over fees or scores.** Hook parameters and the router allowlist are immutable; nobody can change a fee, unblock an agent or edit a score after deploy. A new parameter set means a new hook and a new pool.
- **The keeper is a convenience, not an authority.** On our resolver it can write only four kinds of text record (EAC setter grants): `nametag.score`, `agent-context`, `agent-endpoint[mcp]`, and each fleet agent's ENSIP-25 key. It can also call the public `checkpoint`, `grade` and `refresh`. Through the hook alone it cannot change any state that a stranger couldn't. If it stops, grading still happens on every swap. The ENS score is a mirror; the hook's storage is the truth.
  - ENSv2 setter grants are per key and cover every name on the resolver, not one name. A leaked keeper key could therefore rewrite those records on any name under our parent, including putting a pruned fleet agent's ENSIP-25 link back, or pointing a fleet agent's `agent-endpoint[mcp]` at another server. An agent that reads that record should check it against the page's address. By clearing a fleet agent's ENSIP-25 link it could also get that agent unenrolled by anyone's `refresh`, until the deployer sets the link again. It could not change a score, a block or an address in the hook: a blocked record stays blocked, and `enroll` refuses it (`PreviouslyBlocked`).
- **Fleet names are ours; visitor names are the visitor's.** The fleet's names live on our resolver, so we could change their records. A visitor's name is a token they own, on a resolver where they hold every role but upgrade, so neither the server nor the deployer can change its records. The server's faucet wallet can register labels that are not taken under our parent, and nothing else; a leaked key could squat unused labels. The keeper holds root `setText` on each visitor resolver, which covers every text key of that name, the ENSIP-25 link included; it uses it only to mirror the score, and the visitor can revoke it. The visitor can also write any `nametag.score` there, so a visitor's ENS score is self-attested; the hook's `agentOf` is the truth, and the page and `/mcp` read the hook. The keeper writes to a visitor's name only while it points at the resolver the page created for its owner and that resolver still runs the ENS implementation, with a gas ceiling and a daily cap per name. Claims are signed by a plain account (EOA): the hook names the swapper by `tx.origin`, and `enroll` comes from the account itself. The hook caches the account at enroll time and only `refresh` can unenroll.
- **Identity is checked at enrollment, not on every swap.** A transferred name keeps its cached account until someone calls `refresh`, and anyone can.
- **`enroll` trusts two upgradeable contracts it does not control.** The ENS Universal Resolver proxy and the ERC-8004 Identity Registry are both upgradeable by their operators (docs/FACTS.md). `enroll` and `refresh` trust what they return at that moment. If either one lied, a name could enroll to the wrong account or lose its enrolment; it could not change a score or unblock anyone.
- **Only names that resolve on chain can enroll.** Names served by an off-chain (CCIP-Read) resolver cannot be checked by a contract. They still trade, at the `ANON` fee.
- **Sybil identities.** A fresh identity costs a Sepolia ENS name and an ERC-8004 entry and starts at `PROBATION` (0.30%). The 0.05% tier must be earned with graded benign volume, capped by an allowance that toxic grades claw back. So an informed trader that rotates identities pays 0.30% rather than 1.00%, never 0.05%. That is the remaining gap, and PROOF.md states it.
- **Markout limits:**
  - The grade sees this pool only, over a `W`-block horizon. Information that pays off later than `W` blocks, or is realised in another venue, is not graded.
  - Someone could hold the pool price away from fair value across a block boundary to make an honest agent look toxic. On mainnet that costs real money, because arbitrageurs trade against them. **On Sepolia it is cheap:** there are few arbitrageurs and the tokens are free, so the demo shows the mechanism, not its economic security. On the live page anyone can press "swap as `steady`" and then push the price: that can cost `steady` its TRUSTED tier, but the server stops trading it before it could reach the block floor (section 3).
  - Any window price beyond the threshold makes the trade toxic, not only the closing one. A move that reverses inside the window still counts, which raises the false-toxic rate from noise. Module 5's simulation measures that rate (docs/PROOF.md, Numbers); the rule is revisited only if it is too high (ADR-0002).
  - **The score counts trades, not volume.** Every graded trade of at least `minAmount0` moves the score by `REWARD` or `PENALTY`, whatever its size. An agent can reach `GOOD` with many minimum-size benign trades, paying 0.30% on each. What that buys is capped: the TRUSTED allowance grows by `amount0 / C` per benign trade, so cheap trades earn a small allowance, and each toxic grade claws back `C ×` its size (ADR-0002).
  - **The amount0 estimate.** When the swap names a token1 amount, the tier check converts it at the block-open price. Price impact and earlier swaps in the block can make the real amount0 larger, so one trade can overshoot the remaining allowance. The real amount0 is what is queued and graded. A swap priced at an identity tier whose real amount0 falls below `minAmount0` (for example a partial fill at a price limit) is not queued; what escapes grading is less than `minAmount0`.
  - **Expiry.** An entry still expires ungraded if more than `R` touched blocks pass before it is graded, for example if more than `K` entries close in every block for a long time. Expiry claws back the allowance but leaves the score alone, so a flood can delay a toxic score change. The flood's own trades are graded and pay their fees.
  - Random price noise can mark an honest trade toxic. θ and W are chosen so that this stays rare, and the simulation reports the false-toxic rate it measured.
- **The simulation assumes flow stays.** In it, every pool gets the same trades (ADR-0007): anonymous flow keeps trading at 1.00%, and honest agents do not trade more at a lower fee. Real flow could move either way, so PROOF.md reports the LP result by flow and says which part each assumption carries.
- **`tx.origin` for direct calls.** Used only for routers not on the allowlist. An EOA agent that calls a malicious contract could have its identity used in a swap it did not intend; that swap is still graded fairly.
- **Gas at 100x.** Each swap pays:
  - one block-open snapshot per block
  - up to `K` grades, each scanning at most `W + 1` snapshots
  - one two-slot queue write for identity swaps

  The queue never blocks a swap. The measured gas per tier goes in PROOF.md.
- **Testnet only.** Sepolia, test tokens, names paid for with the registrar's free test token. No mainnet deployment.
- **Zero spend.** The project spends no money at all.
  - Sepolia ETH comes only from no-cost faucets that need no mainnet balance.
  - RPC access uses free public endpoints or free API tiers.
  - The live page runs on the founder's existing server, with no new domain, paid API or card-gated trial.
  - The demo wallets behind the no-wallet buttons are funded only from those faucets, and a daily cap in code stops anyone draining them.
  - Consequences for the design:
    - there is no mainnet ENS name (the ENS mainnet bonus is out of reach)
    - the fleet stays small, to save faucet ETH
    - visitor subname claims are rate-limited
    - the simulation runs locally in Foundry

  Any step that would cost money stops and goes back to the founder.

## 6. Stand-ins

Each stand-in is labelled in the README and in the UI.

| Stand-in | Why | Label |
|---|---|---|
| ntUSD / ntETH test tokens | We control supply and liquidity on Sepolia at no cost | "test tokens" on every amount |
| Our own seeded LP position | Someone has to provide the first liquidity; its fee income is what the demo measures | "seeded by the project" on the LP panel |
| `mover`, the scripted informed price move | Real informed flow is not available on demand on a testnet | "scripted informed flow" in the feed |
| Fleet agents `steady`, `sniper`, `anon` and their clones | Show each tier on demand | Fleet names under our parent; `agent-context` says "demo agent" |
| Demo swaps sent by the server for visitors with no wallet | A visitor with no Sepolia ETH still sees a real swap priced live | "sent by demo agent `<name>`" on the swap row |

Real, not stand-ins:
- the hook, the pool, the fees, the grades and the reverts on Sepolia
- the ENSv2 names, records and EAC grant
- the ERC-8004 entries
- the keeper's writes
- every visitor action from a visitor's own wallet

## 7. Demo

The script lives in docs/DEMO.md (spoken lines written after module 3). The consequence appears in the first 60 seconds.

**Video rules (the event's, plus ours):** 3:30–3:50 long, inside the event's 2:00–4:00 window. Recorded at 1080p; the event minimum is 720p. Real time, no speed-up. The founder's own voice, recorded live, with no music bed and no synthetic voiceover. Uploaded to ETHGlobal with the submission.

| Time | Beat | On screen |
|---|---|---|
| 0:00–0:15 | LPs lose money to traders who know more than they do. Agents now have names. What if a name carried a price, earned in this pool? | Title, one sentence |
| 0:15–0:55 | `steady.<parent>.eth` swaps at 0.05%; an anonymous bot swaps the same size at 1.00%. Same pool, two fees; the LP fee counter rises by each fee | Live page feed + explorer |
| 0:55–1:50 | `sniper` trades one block before `mover`, several times. Once each window closes, its trades grade toxic; its `nametag.score` falls in the ENS app; its allowance is clawed back; then its next identity swap reverts `AgentBlocked` | ENS app record, explorer revert |
| 1:50–2:25 | The keeper prunes `sniper` and regrows the fleet from its best agent: `steady-2` appears under the same parent and enrolls at `PROBATION` | ENS app subtree, `Enrolled` event |
| 2:25–3:00 | Measured, on the same simulated flow: LP net result in a static 0.30% pool vs the Nametag pool, the fees the honest agent saved, and the false-toxic rate (method in docs/PROOF.md) | One chart |
| 3:00–3:30 | Anyone can try it from the link. A fresh browser with no wallet presses "swap as `steady`" and sees the fee charged. A visitor with a wallet claims a subname, enrolls and swaps. Another agent asks the MCP endpoint for a fee quote | Live page in a fresh browser, MCP call |
| 3:30–3:45 | What is real, what is a stand-in, where to verify | PROOF.md link |

The parent `.eth` name is chosen in module 2, after an availability check on Sepolia ENSv2.
