# ADR-0001: Language per component: Solidity and TypeScript only
Status: accepted · Date: 2026-12-03 23:25 IST · Decided by: founder (delegated: Rust, Go or another language allowed "if needed" to make it better)
Source: the founder's go-ahead to use Rust or Go; SPEC.md section 3; docs/FACTS.md; docs/notes/ens-agents.md

## Decision
The hook and test tokens are written in Solidity, built and tested with Foundry. Every off-chain part is TypeScript on Node: the ENS setup, the keeper, the agent runner, the live page and its server, and the MCP endpoint. No Rust or Go, because no component has a measurable budget that TypeScript misses.

## Why
The test for a second language: it must produce a number we can show in docs/PROOF.md that TypeScript cannot reach. Nothing passes it.

| Component | Rust or Go would buy | Why not |
|---|---|---|
| `NametagHook`, `TestToken` | — | A v4 hook is an EVM contract. The v4 template pins Foundry and solc (docs/FACTS.md) |
| Simulation (~1,000 swaps) | speed | It runs as Foundry tests against the real hook bytecode, so the measured number comes from the code that is deployed. A rewrite in another language would measure a copy. Foundry is already a fast native tool |
| `ens/` setup | — | ENSv2 writes (registrar, PermissionedResolver, Enhanced Access Control) go through `@ensdomains/ensjs` 5.4.0 and viem. Those are the clients the ENS docs list for ENSv2 (docs/notes/ens-agents.md section 6); the docs list none for Rust or Go |
| `keeper/` | latency | It writes about once per Sepolia block (~12 s) during demo runs. There is no latency budget to beat |
| Agent runner, demo swaps | throughput | A few swaps a minute, capped per day by design (SPEC section 3) |
| `web/` page and MCP endpoint | — | Browser code is TypeScript anyway. The server shares the ABI types and viem clients with the keeper and runner |

The cost of a second language is a second toolchain in the Quickstart and a second dependency set to pin and review, on a three-day build.

## Consequences
- SPEC.md section 3 gains a "Languages" table, changed in the same commit as this ADR. docs/BUILD_PLAN.md names the language for each module.
- The Quickstart needs only Foundry and Node. The Node version is pinned in docs/FACTS.md when module 3 adds the first package.
- Revisit only if a measured budget appears that TypeScript misses. Record that budget in a new ADR.
