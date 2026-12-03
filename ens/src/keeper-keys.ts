/**
 * The text records the keeper clears to prune a blocked fleet agent's name, besides its ENSIP-25 link
 * (SPEC section 3, keeper/). `npm run ens:setup` grants the keeper a setter role for each of them, for
 * `nametag.score`, and for each fleet agent's ENSIP-25 key. Pure; no keys, no network.
 */
export const PRUNED_KEYS = ["agent-context", "agent-endpoint[mcp]"] as const;
