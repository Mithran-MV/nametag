# ENS agents research (read 2026-12-03; ensjs 5.4.0 [npm, 2026-11-20], viem 2.58.8 [npm latest])
Base: https://docs.ens.domains (deployments: /learn/deployments)

## 1. ENSv2 on Sepolia: YES (docs say Sepolia runs ENSv2; ENSv1 Sepolia is legacy, "no longer in use")
Source /learn/deployments#sepolia-ensv2. ens-cli README: Sepolia = 2026-10-01 contracts-v2 deploy.
- RootRegistry 0xb458d6a3a77919449d03e7a6903c26827c1ec43f
- ETHRegistry 0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4
- ETHRegistrar 0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3
- UniversalResolverV2 0x24e1d8e068620b647ca097f961a61055f4f42d72; UniversalHelper 0xd453e5bdb62cc3bea84341b1e306319c8ffd7dfe
- UpgradableUniversalResolverProxy 0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe (also ManagedUniversalResolverProxy 0x6d80F2172CFdEc5730fE683860C33d26fC42e6F1)
- PublicResolverV2 0xdc4a563d00f5c3012b699794eb9e13a561be386f; PermissionedResolverImpl 0x115eb53f0c60696633855f90b138178fb40b2b2c; UserRegistryImpl 0x9bd8a88719068d09ecee662f36c0e3856708366a; VerifiableFactory 0xda70306c98e97ece36f997a21368e53298572991
- MockUSDC 0x240b0316df57887dbbe58b586508b19e633a14aa (registration fee token; `mint` has no access control, per /ensv2/tutorial-app-developers); MockDAI 0xf6fac8a58a0be13b9197f27c41b73162fe32572b
- Legacy v1 Sepolia: Registry 0x00000000000C2E074eC69A0dFb2997BA6C7d2e1e, PublicResolver 0xE99638b40E4Fff0129D56f03b55b6bbC4BBE49b5, Controller 0xfb3cE5D01e0f33f41DbB39035dB9745962F1f968
Register .eth (https://docs.ens.domains/ensv2/eth-registrar), commit-reveal, min age 60s, pay in ERC20:
- isAvailable(string label) returns bool
- getRegisterPrice(string label, uint64 duration, IERC20 paymentToken) -> (base, premium)  (ERC20.approve registrar base+premium first)
- makeCommitment(string label, address owner, bytes32 secret, IRegistry subregistry, address resolver, uint64 duration, bytes32 referrer); commit(bytes32)
- register(string label, address owner, bytes32 secret, IRegistry subregistry, address resolver, uint64 duration, IERC20 paymentToken, bytes32 referrer) returns uint256 tokenId
- Easiest: use sepolia.app.ens.domains (ENS app on v2) or ens-cli (section 6).
Subnames (https://docs.ens.domains/ensv2/subnames): (A) cheap: set a PermissionedResolver on parent, write records for full `agent.parent.eth` (wildcard ENSIP-10), no token; (B) owned: deploy UserRegistry via VerifiableFactory, parent.setSubregistry(), registry.register(label, owner, ..., roleBitmap). Exact registry.register signature NOT on that page (see /ensv2/permissioned-registry).
v1 fallback: not used. Nametag uses ENSv2 names on Sepolia (SPEC section 3).

## 2. Enhanced Access Control (https://docs.ens.domains/ensv2/enhanced-access-control, /ensv2/permissioned-resolver)
- Resource=uint256, ROOT_RESOURCE=0 (master). Roles: 4-bit nybbles in uint256; regular low 128 bits, admin = role<<128; max 15 holders/role/resource.
- grantRoles(uint256 resource, uint256 roleBitmap, address account); grantRootRoles(uint256,address); revokeRoles(...); hasRoles(resource, bitmap, account).
- PermissionedResolver roles: SET_ADDRESS 1<<0, SET_TEXT 1<<4, CONTENTHASH 1<<8, ABI 1<<12, INTERFACE 1<<16, NAME 1<<20, DATA 1<<24, LINK 1<<28.
- Setters take DNS-encoded name bytes: setText(bytes name,string key,string value); setAddress(bytes name,uint256 coinType,bytes); setData(bytes,string,bytes).
- ONE text key: grantSetterRoles(bytes setter, address account) where setter = encodeFunctionData(setText,['0x','avatar','']). Resource = uint256(keccak256(bytes(key))). Revoke: revokeRoles(resource, 1n<<4n, account).
- CAVEAT (docs): scoped to KEY, applies to EVERY name on that resolver instance, not one name. For per-name scope, give that name its own resolver instance.
- Without a role, setText reverts EACUnauthorizedAccountRoles.

## 3. ENSIP-25 + ERC-8004 (https://docs.ens.domains/ensip/25)
- Key: `agent-registration[<registry>][<agentId>]`; <registry> = ERC-7930 interop addr hex. Mainnet example: 0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432 (chain 1 + 20-byte addr); agentId must not contain [ or ].
- Verified = text record non-empty on the claimed name (recommended value "1"). Only ONE direction defined: registry entry -> ENS record. Spec does not mandate checking the registry points back to the name (UNKNOWN: whether ERC-8004 agentURI/metadata should name the ENS; add it ourselves for two-way).
- Sepolia ERC-8004 (https://github.com/erc-8004/erc-8004-contracts README): IdentityRegistry 0x8004A818BFB912233c491871b3d84c89A494BD9e; ReputationRegistry 0x8004B663056A597Dffe9eCcC1965A193B7388713. Mainnet 0x8004A169FB4a3325136EB29fA0ceB6D2e539a432 / 0x8004BAa17C55a88189AE136b182e5fdA19dE9b63. No ValidationRegistry address listed.
- ABIs (raw.githubusercontent.com/erc-8004/erc-8004-contracts/master/abis/*.json): Identity: register(string agentURI, tuple[] metadata), register(string agentURI), register(), setAgentURI(uint256,string), setMetadata(uint256,string,bytes), getMetadata(uint256,string). Reputation: giveFeedback(uint256 agentId,int128 value,uint8 valueDecimals,string tag1,string tag2,string endpoint,string feedbackURI,bytes32 feedbackHash); readFeedback(uint256,address,uint64); getSummary(uint256,address[],string,string).
- Sepolia ChainId/ERC-7930 encoding for 0x8004A818...: compute ourselves (chain 11155111 = 0xaa36a7); UNKNOWN: confirm with the ENSIP-25 encoder.

## 4. Records (all Draft)
- ENSIP-26 (/ensip/26): `agent-context` (free text/MD/JSON); `agent-endpoint[mcp|a2a|web]` = URL or ipfs://; via text().
- ENSIP-28 (/ensip/28): `accounts[<chainId>]` = abi.encode(address...); `accounts-chains`; proof `accounts[<chainId>][<lowercase addr>]` = abi.encode(uint256 expiresAt, bytes sig); EIP-712 domain {name "ENS Name Owned Accounts", version "1", chainId=records chain}, struct Consent(node, accountChainId, account, expiresAt); ERC-1271 if contract. ENSIP-24 data records (use setData).
- ENSIP-31 (/ensip/31): `payment-preference` data record = concatenated ERC-7930 addrs (token or native chain id w/ zero-length addr); earlier = higher chain pref.

## 5. On-chain resolution from Solidity (UniversalResolverV2, /ensv2/universal-resolver-v2)
- resolve(bytes dnsName, bytes data) returns (bytes result, address resolver); data = abi.encodeCall(text(bytes32,string)) or addr(bytes32). Also findResolver(bytes) -> (resolver,node,offset), resolveWithGateways, resolveWithResolver(resolver,name,data,gateways).
- Name must be DNS-encoded (length-prefixed labels); namehash still goes inside the resolver calldata for ENSv1-style calls.
- UNKNOWN: whether UR V2 resolve is callable cheaply on-chain (docs are off-chain/viem oriented; it chains CCIP-Read, which contracts cannot do) and gas. Docs: contracts can't do HTTP; offchain names need a client. PermissionedResolver names are on-chain so should work. MEASURE with forge on a Sepolia fork.
- Safer hook design: findResolver once off-chain, store/pass resolver; or cache agent fee tier in the hook via a setter/verify step; do not resolve in beforeSwap unless gas measured. UNKNOWN: v4 beforeSwap gas budget impact (no hard limit, but costs swapper).
- Resolver addr in v2 is per-account: never hardcode (readiness guide).

## 6. Tooling
- ens-cli (https://github.com/ensdomains/ens-cli): NOT on npm; `npm install -g "https://pkg.pr.new/ensdomains/ens-cli/@ensdomains/cli@main"`, bin `ens`; "Not production-ready". `--chain sepolia`. `ens register commit|reveal name.eth --owner 0x.. --json`; `ens resolver deploy`; `ens subregistry deploy|set`; `ens subname create sub.parent.eth --owner 0x.. --chain sepolia`; `ens set text name --key k --value v`; `ens set batch`. Write cmds output unsigned calldata {to,data,value}; you sign/broadcast.
- JS: @ensdomains/ensjs 5.4.0 (latest). v2 writes: `@ensdomains/ensjs/wallet/v2` (setRecords), reads `@ensdomains/ensjs/public/v2` (exports confirmed via npm). Docs: >=5.2.5. viem >=2.35.0 for v2 reads (getEnsText/getEnsAddress on sepolia chain).
- https://docs.ens.domains/building-with-ai/: llms.txt, llms-full.txt, a Context7 MCP server (`@upstash/context7-mcp`); community MCPs gskril/ethereum-mcp, thenamespace/ens-mcp. No ENS-published agent skills found there.

## UNKNOWN
- Registry.register signature; UserRegistry init args (/ensv2/permissioned-registry, /ensv2/registry-template).
- Which Sepolia UR address is right (see friction.md); on-chain UR gas / hook feasibility.
- ERC-7930 string for Sepolia IdentityRegistry; two-way link convention.
- ens-cli version number (none in README).
