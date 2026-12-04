# Demo script

Target length **3:46** (allowed window 3:30–3:50; the event accepts 2:00–4:00). Every shot is the live page or Etherscan: no slides, no title card. The landing page these beats use is now at [nametag.hacklabs.in/classic](https://nametag.hacklabs.in/classic); the site's front door, [nametag.hacklabs.in](https://nametag.hacklabs.in), is the town (ADR-0009), and the logo on the classic pages leads there. The landing page's door, which stamps each tier's fee, is on screen from the first frame. A real no-name swap pays the LPs 1.00% by 0:24, and the refusal follows by 0:46.

## Recording rules

| Rule | Value | Check before upload |
|---|---|---|
| Length | 3:30–3:50 | `ffprobe` duration (command below) |
| Resolution | 1920×1080, 30 fps; never below 1280×720 | `ffprobe` width and height |
| Audio | the founder's own voice, recorded live. No music bed, no stingers, no synthetic voiceover | one audio stream; listen through once |
| Speed | real time, no speed-up | waits for a block are cut, never sped up |
| Capture | screen recording on the computer, not a phone filming a screen | — |
| Where | uploaded to ETHGlobal with the submission | the submission page plays it |

```
ffprobe -v error -show_entries format=duration:stream=codec_type,width,height,r_frame_rate -of compact demo.mp4
```

## Before recording

Check these within five minutes of recording, and again before each retake:
- `curl -s https://nametag.hacklabs.in/api/actions` shows `demo.steady.enabled` true and `demo.steady.tier` `"TRUSTED"`, and `yourLeftThisHour` is at least 2.
- `curl -s "https://nametag.hacklabs.in/api/agent?name=steady.nametag.eth"` shows `hook.allowance0` at least 100,000,000 (100 ntUSD) more than `hook.pending0`. A 100 ntUSD swap is TRUSTED only if it fits the allowance. So after a take, wait at least two minutes for the keeper to grade steady's swap before the next one.
- `curl -s "https://nametag.hacklabs.in/api/agent?name=steady-2.nametag.eth"` gives `steady-2`'s tier and allowance for beats 6 and 7. If it is TRUSTED, say "it has already earned TRUSTED on its own record" instead of the allowance clause.
- Before beat 8, steady's earlier swap must be graded: its card in "Look up a name" (the app's Agents tab) must read "0.00 waiting to be graded". The MCP quote is for 100 ntUSD, so it answers VERIFIED while that swap is pending.
- Open the refused transaction, linked under "Turned away, on chain" ("The same swap, sent and refused"), in a second tab before recording. Beat 4 opens steady's swap from its receipt.
- Beats 1 to 4 stay on the landing page at `/classic`. Beats 5 to 8 use the app's tabs ("Launch app"): Live, Agents (the fleet and the lookup) and MCP. Beat 9 goes back to the landing page by its address, `/classic` (the logo now leads to the town), and beat 10 to the footer with End.
- Optional, if a take has time to spare: the same first two beats can be shot in the town at `/`. Talk to the merchant at the trading cart and send the no-name swap, then go back to the town and watch the agent reach the gate. Then talk to the blocked agent in the lock-up. Both finish quests on screen.

## Beats

The spoken lines are the script; say them in your own words if a line runs long, but keep every number as written. Numbers in *italics* are read off the screen on the day.

| Time | On screen | Said | What it proves |
|---|---|---|---|
| 0:00–0:24 | Landing page top: the door. Click "Try it with no wallet", then press "Swap with no name" at about 0:05; the wait for the block is cut; the receipt lands beside the buttons | "LPs lose money to traders who know more than they do, and agents now trade under names. Nametag is a Uniswap v4 hook on Sepolia that prices every swap by who is swapping. A hundred ntUSD with no name: the hook charged one percent, paid to the pool's LPs." | A real swap and the fee it paid to the LPs; the tiers' fees on the door are read from the hook |
| 0:24–0:46 | Landing page: "Turned away, on chain", then its "The same swap, sent and refused" link on Etherscan | "The bottom of the ladder: blocked. `sniper.nametag.eth` is blocked. The page just dry-ran a swap from sniper's own account: the hook reverts it with AgentBlocked. Here's the same swap, sent for real. Etherscan shows it failed, but can't show why, because v4 wraps the hook's error." | A live `eth_call` that reverts `AgentBlocked`, and the refused transaction |
| 0:46–1:06 | Back up to "Try it with no wallet": "Swap as steady.nametag.eth", its receipt. The wait is cut | "Now the same hundred as `steady.nametag.eth`: point zero five percent, a twentieth of the no-name fee. The pool graded steady's past trades as clean, and this trade fits the allowance they earned." | The same pool and size at the TRUSTED fee, with the LP fee on the receipt |
| 1:06–1:20 | Etherscan: steady's swap, Logs tab, the hook's `SwapPriced` event | "On Etherscan, the hook's own event for that swap: tier three, which is TRUSTED, and fee five hundred, which is point zero five percent." | The tier and fee, recorded by the hook on chain |
| 1:20–1:56 | App, Live tab: press "Show older events", scroll to sniper's rows. Fallback: the "Blocks" filter, or sniper's card in "Look up a name" | "How did sniper get blocked? It traded twice, each time one block before a big scripted price move, our stand-in for informed flow. The hook graded each trade over the next five blocks: the price ran past sniper's execution price, in its favour, by more than point three percent. Toxic, twice. Score minus six, the floor. That name, account and ERC-8004 entry can never enroll again; the account can still trade, as a stranger, at one percent." | `Graded` toxic twice, then `AgentBlocked`, from the hook's events |
| 1:56–2:16 | App, Agents tab: "The fleet" | "When sniper was blocked, the fleet regrew: `steady-2` enrolled from its own key, inheriting nothing, and is *VERIFIED* now on its own record. Visitors can do the same from their own wallet, in the app's Name tag tab, as our browser test did: the `e2e` names in the feed." | Each tier on chain: ANON, TRUSTED, VERIFIED, and the refusal; names enrolled from their own wallets |
| 2:16–2:42 | Agents tab: "Look up a name", sniper's card, then steady-2's | "The score is in ENS too: a keeper writes it into each agent's text record. Sniper: minus six after two graded trades, and its agent records pruned. Steady-2: score *seven* from *nine* trades of its own, but an allowance of *forty-five* ntUSD, under this hundred, so it pays point three. Any app or agent can read this before trading." | `nametag.score` read back through the ENS Universal Resolver, and the allowance that sets the tier |
| 2:42–2:58 | App, MCP tab: "Ask before you trade", press "Ask for steady.nametag.eth's fee" | "Agents can ask directly. Each live fleet agent's ENS record points to this MCP endpoint. A fee quote for steady: *TRUSTED*, *five hundred*, read from the hook just now." | The MCP answer, live |
| 2:58–3:24 | Landing page top (go to `/classic`): the door and its three rules | "Simulated, over forty runs: Nametag's LP beat a plain point-three pool in thirty-nine, because strangers pay one percent. Once blocked, an informed trader pays one percent: LPs win back a third of their loss to it, unless it rotates names. And a flat one-percent pool earns LPs more, by charging named agents one percent too. It's all in the README." | The simulation's numbers, from the README section "What the LP gets" |
| 3:24–3:46 | The door, then the footer (End key): "What is a stand-in" | "One percent for strangers, an earned discount for proven agents, a revert for agents that hurt LPs. The tokens, our liquidity, the mover and the fleet are labelled stand-ins, and identity is free on Sepolia, so a blocked agent can return under a new name. The rest is live." | The stand-ins, named on the page |

Where the spoken numbers come from:
- the fee tiers: the hook's parameters, which the page reads from Sepolia and `node scripts/check-proof.mjs` compares
- sniper's two toxic grades, its score of −6 and its block: docs/PROOF.md, "The block"
- the simulation: the README section "What the LP gets", written by `scripts/sim-report.mjs` from `sim/results.jsonl`
  - "thirty-nine" of forty is 20 of 20 runs with ±2% news plus 19 of 20 with ±1% news, against the static pool.
  - "because strangers pay one percent": the gain is the arbitrageur's and the anonymous trader's rows, which pay 1.00% instead of 0.30%.
  - "a third" is the informed agent's LP row with ±2% news: −479 ntUSD a run in the static pool against −303 in the Nametag pool (47% with ±1% news). The gain is fees, not a smaller loss to price moves: the agent paid 86 ntUSD a run in the static pool and 260 in the Nametag pool, where it pays 1.00% once blocked.
  - "wins it all back": in `nametag-rotate`, −478 against the static pool's −479.
  - "earns LPs more" is the flat pool, ahead of Nametag in 20 of 20 runs in both settings. "Named agents" are the honest agents, which pay 0.30% or 0.05% in the Nametag pool and 1.00% in the flat pool.
- The no-name swap's LP fee on the receipt is that swap's own. Most of the pool's total LP income on chain came from `mover`'s scripted 1.00% swaps (docs/PROOF.md), so the script does not quote the total.

## Fallback if the network fails while recording

If a demo-swap button is off, or Sepolia is slow:
- For beats 1 and 3, show the latest no-name and steady rows in the app's Live tab (filter "Swaps"). Then open them on Etherscan.
- For beats 1 to 4, the tier table in docs/PROOF.md links one recorded swap per tier on Etherscan.

Say on camera that these are recorded swaps, and when they ran.
