# Friction log

Partner SDK or docs surprises: Expected / Actual / Repro / Suggestion.


## ENS docs: conflicting Universal Resolver addresses (2026-12-03)
Expected: one Sepolia UR address. Actual: /learn/deployments lists UpgradableUniversalResolverProxy 0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe (and UniversalResolverV2 0x24e1...2d72); /web/ensv2-readiness says UR is 0x2222222222222222222222222222222222222222 (and 0x1111... means outdated lib); tutorial-app-developers says same address on mainnet and Sepolia. Repro: fetch those three pages. Suggestion: state per-chain proxy address once and link; document how a Solidity contract should call it (no on-chain resolution page exists).
## ENS docs: setter role scope vs "delegate one record to an agent"
Expected: grant an agent edit rights to one text record of one name. Actual: grantSetterRoles scopes by key but applies to all names on the resolver; per-name needs a separate resolver instance. Suggestion: surface this in the EAC guide.

## Uniswap: msg.sender guide sample is unsafe; HookMiner path moved (2026-12-03)
- Expected: guide sample for IMsgSender gates on trusted routers; docs HookMiner import path works against v4-periphery main.
- Actual: sample `_beforeSwap` never reads `verifiedRouters` and `addRouter`/`removeRouter` have no access control; `v4-periphery/src/utils/HookMiner.sol` returns 404 on main (only test/shared/HookMiner.sol), while v4-template still imports the src/utils path via a pinned submodule.
- Repro: read https://developers.uniswap.org/contracts/v4/guides/accessing-msg.sender-using-hook ; `git clone --depth 1 https://github.com/Uniswap/v4-periphery && find . -name 'HookMiner*'`.
- Suggestion: fix the sample (onlyOwner + require trusted) and document where HookMiner lives now.
