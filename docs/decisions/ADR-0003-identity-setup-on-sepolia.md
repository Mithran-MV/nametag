# ADR-0003: Identity setup on Sepolia ENSv2 and ERC-8004
Status: accepted · Date: 2026-12-04 00:45 IST · Decided by: the founder (the parent name); the agent on autopilot, under the founder's standing approval of 2026-12-04 (everything else)
Source: docs/BUILD_PLAN.md module 2; SPEC.md sections 3 and 4; docs/notes/ensv2-writes.md (each ENSv2 call verified on a Sepolia fork)

## Decision
- **Parent name `nametag.eth`**, the founder's decision ("Yes, nametag.eth", 2026-12-04). It was registered to the deployer for one year through the ETHRegistrar's commit-reveal, paid in the registrar's MockUSDC.
- **Real subnames.** A UserRegistry is set as the parent's subregistry. Each agent's subname is a token in it, owned by the deployer.
- **One PermissionedResolver** for the parent and every subname, owned by the deployer.
- **Fleet keys derived from the deployer key** in code: `keccak256(deployerKey ‖ "nametag/agent/<label>")`.
- **Each agent registers its own ERC-8004 entry** from its own account. Its `agentURI` is a `data:` URI holding the registration card, and its metadata `ens` is the name.
- **The hook reads names through the Universal Resolver proxy** `0xeEeE…EeEe`, the address the ENS docs and ensjs both use.
- **Two refusals the module 1 review asked for:**
  - only the account itself can call `enroll` for itself (`NotTheAccount()`)
  - `refresh` needs at least 2M gas (`OutOfGas()` otherwise). Each lookup is a static call given exactly 400k gas, and the hook copies at most 1,024 bytes of the answer, decoded by hand. So a failed, oversized or malformed answer is a failed check, never a revert

## Why
- **Real subnames.** The demo shows the fleet as a subtree in the ENS app. Wildcard records on the parent's resolver would resolve, but they are not tokens, and the app likely does not list them (docs/notes/ensv2-writes.md §3). The UserRegistry costs about 0.9M gas once and about 0.5M per subname, which is free on Sepolia.
- **One resolver, deployer-owned.** We own every name on it, so the keeper's resolver-wide setter grant for `nametag.score` is safe (SPEC section 3). The deployer owning the subnames is what lets the keeper prune a blocked agent's subname.
- **Derived keys.** `.env` keeps one secret. Each agent still has its own account and nonce sequence, which the identity binding requires.
- **Self-registered ERC-8004 entries.** ERC-8004 clears `agentWallet` on transfer, and registering from the agent's own account is the path a visitor takes too. A `data:` URI needs no hosting.
- **UserRegistry implementation.** Two exist on Sepolia, and the docs and ensjs disagree (friction.md). We use ensjs 5.4.0's `0x0822…a126`, since ensjs is what writes to it.
- **`NotTheAccount()`.** Every link `enroll` checks can be set up without the account's consent: an ERC-8004 entry can be transferred to any account with its `ens` metadata intact, and a name's owner can point it at any account. The first version refused a third party only when the account was already enrolled. The module 2 review showed that a third party could therefore enroll an account that was not yet enrolled, under the third party's own name, and then get that name blocked. After that, every enrolment the account tried inherited the block. Now only the account itself can enroll. The fork test `test_revertsNotTheAccount_aThirdPartyCannotForceAnAccountUnderItsOwnName` replays the attack.
- **`refresh`'s minimum gas and bounded lookups.** Anyone can call `refresh`, and any name owner can run their own resolver. Neither may decide it.
  - The first version reverted `OutOfGas()` when a lookup failed with under 1/63 of its gas left. The module 2 review showed two problems with it:
    - starving the resolver one call below the Universal Resolver slipped past that check;
    - a resolver could answer with a huge revert reason or return value sized to the gas left, and the check then turned the lookup into a revert of `refresh` at any gas limit, keeping a stale enrolment alive.
  - A third review round found that a resolver could also answer honestly after burning all the gas it was given, leaving the hook too little to finish.
  - Now:
    - every lookup is given `LOOKUP_GAS` (400k) and no more, against the ~70-90k a real one costs;
    - `refresh` refuses to start with under `REFRESH_MIN_GAS` (2M), enough for four full lookups, so every lookup gets exactly 400k whatever gas the caller sends;
    - every lookup copies at most `MAX_ANSWER` (1,024) bytes;
    - any failed lookup is a failed check.
  - Tests:
    - test/RefreshLookups.t.sol uses test doubles to replay the gas burner, both bombs, malformed, short, over-long and bad-offset answers. Each of those fails when the guard it covers is removed.
    - The starved-resolver test puts the resolver behind a proxy, as on Sepolia. Without the 2M minimum it fails, which pins the minimum on its own (module 3).
    - The fork test sweeps `refresh` from 40k gas to 200k above the minimum on the real contracts.

## Consequences
- deployments/sepolia.json holds the parent, resolver, subregistry and agent entries. The fork tests read them from there.
- Module 3 adds `pool` and `hook` to each agent's `agent-context` and sets `payment-preference` once ntUSD exists.
- Module 3 grants the keeper the `nametag.score` setter role, and spawns new fleet agents with `npm run ens:setup -- <label>`.
- A visitor's subname (module 4) uses the same UserRegistry and resolver. The visitor registers its own ERC-8004 entry from its own wallet.
