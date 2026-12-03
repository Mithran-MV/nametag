# ADR-0006: Visitor names get a resolver of their own
Status: accepted (on autopilot) · Date: 2026-12-04 03:40 IST · Decided by: autopilot, within SPEC section 3 ("claim a subname") and BUILD_PLAN module 4
Source: SPEC section 3, visitor actions; docs/notes/ensv2-writes.md; `test/fork/VisitorClaimFork.t.sol`, run against Sepolia on 2026-12-04

## Decision
A visitor claims `<label>.nametag.eth` from the live page, and gets a name whose records only the visitor can change.
- **The page's server sends two transactions**, from the faucet wallet. It is the page's one service wallet and holds no fleet role.
  1. It deploys a PermissionedResolver proxy for this visitor through the ENSv2 VerifiableFactory. The proxy's `initialize` grants every role to the visitor, and grants `setText` to the keeper so it can mirror `nametag.score`. In the same call it seeds four records: `addr` = the visitor, `agent-context` (`"role":"visitor"`, the pool and the hook), `agent-endpoint[mcp]` and `payment-preference`.
  2. It registers the label in our UserRegistry, with the visitor as owner, that resolver, and the owner roles to change resolver and subregistry.
- **The visitor does the rest from their own wallet**, as for any agent:
  - registers in the ERC-8004 Identity Registry with `ens` metadata naming the subname
  - writes the ENSIP-25 record on their own resolver
  - calls `enroll`
  - swaps with their name in `hookData`
- **The faucet wallet gets one more role**, granted once by the deployer through `npm run ens:setup`: `ROLE_REGISTRAR` on our UserRegistry, to register labels that are not taken.
- **Caps in code**, like the faucet: one claim per address per 30 days, two per IP per day, 30 per day in all. Labels are 3 to 24 characters of `a-z`, `0-9` and `-`, with no hyphen at either end. Our own labels are reserved: the fleet, its clones and the service names. The claim stops while the wallet is below the faucet's gas floor.

## Why
- **SPEC's version cannot work without the deployer key on the server.** SPEC had the server write each visitor's ENSIP-25 record on our one shared resolver. On an ENSv2 PermissionedResolver, a write role covers either one record key on every name, or every key at the root. There is no role for one name (docs/notes/ensv2-writes.md). The ENSIP-25 key contains the visitor's agentId, which exists only after the visitor registers. So each new key would need a fresh grant from the resolver's admin: the deployer, whose key never goes on the server. A root grant to the server would let a leaked server key repoint the fleet's names.
- **A resolver per visitor makes the name the visitor's.** SPEC section 5 said "our subnames are ours": we could change a visitor's records. Now the visitor holds every role on their resolver and owns the subname token, so neither the server nor the deployer can change their records. The keeper's `setText` grant is visible on chain, and the visitor can revoke it.
- **The server's power stays small.** The fork test against Sepolia shows each limit:
  - the faucet wallet cannot write a visitor's records after the resolver is created
  - it holds no role on the fleet's resolver
  - `register` refuses a label that is already taken, so it cannot take `steady` or any other existing name
- **It costs little.** Measured on a Sepolia fork: about 327k gas for the resolver, 194k for the subname, and 423k for the visitor's `enroll`.

## Consequences
- SPEC sections 3, 4 and 5 change in the same commit as this ADR. Section 3 describes the flow above, section 4 adds the visitor's resolver, and section 5 replaces "our subnames are ours" with the new trust statement.
- `ens/src/setup.ts` grants `ROLE_REGISTRAR` to the faucet wallet.
- The new `server/src/claim.ts` holds the label rules, the records and the calls. `server/src/runner.ts` runs claims on the faucet wallet's queue, behind `GET /api/name` and `POST /api/claim`.
- The keeper writes `nametag.score` to the name's own resolver, read from our UserRegistry, so visitor names are mirrored too.
- On the page, the own-wallet section gains the five steps, each read back from chain. The browser test walks them with a throwaway wallet.
- **Limits (PROOF.md):**
  - a leaked faucet key could register unused labels under `nametag.eth`; it cannot change existing names or anyone's records
  - a leaked keeper key could rewrite text records on visitor resolvers, as it can on the fleet's
  - test names from the browser test stay on Sepolia as `e2e-…` subnames
