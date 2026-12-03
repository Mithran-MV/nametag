# Handoff

Append at most 10 lines per module: what exists, key paths, public interfaces, measured numbers, open issues, next module.

## module-0 (2026-12-03)
- Exists: SPEC.md v0.2 (reviewed, see docs/REVIEWS.md), docs/FACTS.md (40 verified, 1 open), research notes in docs/notes/, docs/BUILD_PLAN.md, secret and public-repo guards. No contract or app code.
- Open fact: which Sepolia Universal Router deployment is current (three candidates in docs/FACTS.md). PoolSwapTest works meanwhile, with identity by `tx.origin`.
- Open choice: the parent `.eth` name, picked in module 2 after an availability check on Sepolia ENSv2.
- Needed before module 3: a Sepolia deployer key in `.env`, funded from a no-cost faucet, and a free-tier explorer API key for source verification. Zero spend: stop and ask if any step needs money or a card.
- Next: module 1, `NametagHook` core, test first, on the v4-template pins in docs/FACTS.md.
