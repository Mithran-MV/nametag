# Problem log

Problems that cost time or nearly broke something: symptom, cause, fix, prevention. Newest last.

## 2026-12-04 — Swaps and checkpoints ran out of gas on Sepolia (module 3)
- **Symptom.** In the first demo run, two of `steady`'s swaps and most keeper `checkpoint` calls reverted, though every one had passed `eth_estimateGas`. A checkpoint estimated at 48,198 gas used all of it; the same call that succeeded used 176,008.
- **Cause.** The node estimates on top of the latest block. If that block already holds the hook's price snapshot, the estimate skips the snapshot write and the grading, but the transaction lands in the next block, where it is the first touch and does both. Sepolia's current gas schedule makes that state write expensive.
- **Fix.** Agents and the keeper send every hook call with `withMargin(estimate)` = estimate + 20% + 600k (agents/src/pool.ts). Unused gas is not charged. A regression test pins the margin to the cases seen (agents/test/revert.test.ts).
- **Prevention.** Dry-run on a fork with live gas rules (ADR-0004). Never trust a bare estimate for a call whose cost depends on being first in its block.

## 2026-12-04 — The keeper skipped the prune of a blocked name (module 3)
- **Symptom.** After `sniper` was blocked, the keeper called `refresh`, but the name stayed enrolled: its records had not been cleared.
- **Cause.** The keeper checked each record with a direct `text(node, key)` call on the PermissionedResolver. In ENSv2 that call reverts, the keeper read the revert as an empty record, and skipped clearing it. The same RPC run also crashed the keeper once: `getLogs` up to a head that the load-balanced endpoint's other node had not reached yet.
- **Fix.** Records are read through the Universal Resolver (ens/src/records.ts, shared with the setup script). The keeper reads logs one block behind the head, keeps its cursor until a read succeeds, and retries failed passes; its writes are idempotent. Rerun from the block before `AgentBlocked`, it pruned `sniper` and `refresh` unenrolled it.
- **Prevention.** Read ENSv2 records only through the Universal Resolver. Treat a failed read as unknown, never as empty.
