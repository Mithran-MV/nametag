# Demo script

Target length **3:46** (allowed window 3:30–3:50; the event accepts 2:00–4:00). Every shot is the live page or Etherscan: no slides, no title card. The landing page these beats use is at [nametag.hacklabs.in/classic](https://nametag.hacklabs.in/classic); the site's front door, [nametag.hacklabs.in](https://nametag.hacklabs.in), is the town (ADR-0009), which beat 9 shows, so a judge who opens the link finds what the video showed. The landing page's door, which stamps each tier's fee, is on screen from the first frame. A real no-name swap pays the LPs 1.00% by 0:24; the live refusal and the blocked agent's score in ENS follow by 0:50.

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
- `curl -s https://nametag.hacklabs.in/api/actions` shows `demo.steady.enabled` true and `demo.steady.tier` `"TRUSTED"`, and `yourLeftThisHour` is at least 3 (beats 1, 3 and 9 each send one swap).
- `curl -s "https://nametag.hacklabs.in/api/agent?name=steady.nametag.eth"` shows `hook.allowance0` at least 100,000,000 (100 ntUSD) more than `hook.pending0`. A 100 ntUSD swap is TRUSTED only if it fits the allowance. So after a take, wait at least two minutes for the keeper to grade steady's swap before the next one.
- `curl -s "https://nametag.hacklabs.in/api/agent?name=steady-2.nametag.eth"` gives the numbers beat 6 reads off the screen: `hook.score`, `hook.graded`, `hook.allowance0` and `quote.tier`. On 2026-12-04 they were 7, 22, 110 ntUSD and TRUSTED. If `quote.tier` is VERIFIED on the day, say "so a hundred is above its allowance, and it pays point three".
- Before beat 8, steady's earlier swap must be graded: its card in "Look up a name" (the app's Agents tab) must read "0.00 waiting to be graded". The MCP quote is for 100 ntUSD, so it answers VERIFIED while that swap is pending.
- Open these tabs before recording:
  - the app's Agents tab with sniper's card in "Look up a name", for beat 2;
  - steady's recorded 300 ntUSD VERIFIED swap on Etherscan, [0x184b3fbc…](https://sepolia.etherscan.io/tx/0x184b3fbc729c0ce33458daabaaf347e17891648d4a568a5a17345536da48eef9) from docs/PROOF.md, for beat 7.
  Beat 4 opens steady's swap from its receipt.
- Open the town at `/` and pick the character and the map, so beat 9 starts in town. The title remembers both, and "Enter the town" is one click.
- Where each beat is:
  - Beats 1, 3 and 4 are on the landing page at `/classic`. Beat 2 starts there and cuts to the lookup card.
  - Beats 5 to 8 use the app's tabs ("Launch app"): Live, Agents (the fleet and the lookup) and MCP.
  - Beat 9 is the town at `/`.
  - Beat 10 goes back to the landing page by its address, `/classic`, and beat 11 to its footer with End.

## Beats

The spoken lines are the script; say them in your own words if a line runs long, but keep every number as written. Numbers in *italics* are read off the screen on the day.

| Time | On screen | Said | What it proves |
|---|---|---|---|
| 0:00–0:24 | Landing page top: the door. Click "Try it with no wallet", then press "Swap with no name" at about 0:05; the wait for the block is cut; the receipt lands beside the buttons | "LPs lose money to traders who know more than they do, and agents now trade under names. Nametag is a Uniswap v4 hook on Sepolia that prices every swap by who is swapping. A hundred ntUSD with no name: the hook charged one percent, paid to the pool's LPs." | A real swap and the fee it paid to the LPs; the tiers' fees on the door are read from the hook |
| 0:24–0:50 | Landing page: "Turned away, on chain". Hold on its live dry-run line, then cut to the app's Agents tab: sniper's card in "Look up a name", on `nametag.score` | "The bottom of the ladder: blocked. The page just dry-ran a swap from `sniper.nametag.eth`'s own account, and the hook reverts it with AgentBlocked, live. The record that blocked it is in ENS: sniper's `nametag.score` text record reads minus six from two graded trades. Any app or agent can read it before trading." | A live `eth_call` that reverts `AgentBlocked`; `nametag.score` read back through the ENS Universal Resolver |
| 0:50–1:10 | Back to the landing page, "Try it with no wallet": "Swap as steady.nametag.eth", its receipt. The wait is cut | "Now the same hundred as `steady.nametag.eth`: point zero five percent, a twentieth of the no-name fee. The pool graded steady's past trades as clean, and this trade fits the allowance they earned." | The same pool and size at the TRUSTED fee, with the LP fee on the receipt |
| 1:10–1:24 | Etherscan: steady's swap, Logs tab, the hook's `SwapPriced` event | "On Etherscan, the hook's own event for that swap: tier three, which is TRUSTED, and fee five hundred, which is point zero five percent." | The tier and fee, recorded by the hook on chain |
| 1:24–1:46 | App, Live tab: press "Show older events", scroll to sniper's rows. Fallback: the "Blocks" filter | "How did sniper get blocked? Twice it traded one block before a big scripted price move, our stand-in for informed flow. The hook graded each trade over the next five blocks: the price ran past sniper's fill by more than point three percent. Toxic, twice: score minus six, the floor, blocked for good." | `Graded` toxic twice, then `AgentBlocked`, from the hook's events |
| 1:46–2:08 | Agents tab: "The fleet", then steady-2's card in "Look up a name" | "When sniper was blocked, the fleet regrew: `steady-2` enrolled from its own key, inheriting nothing. On its own record, score *seven* from *twenty-two* graded trades, and an allowance of *a hundred and ten* ntUSD, so a hundred-ntUSD trade is *TRUSTED*. Visitors enroll the same way from their own wallet: the `e2e` names in the feed are our browser test's." | Names enrolled from their own wallets; the score in ENS and the allowance in the hook that set the tier |
| 2:08–2:20 | Etherscan: steady's recorded 300 ntUSD swap, Logs tab | "Above its allowance, the same name pays the verified fee: steady selling three hundred paid point three percent. Recorded here." | The VERIFIED tier on chain, from docs/PROOF.md |
| 2:20–2:36 | Pause the recording until steady's card in "Look up a name" reads "0.00 waiting to be graded" (the wait is cut). Then the app's MCP tab: "Ask before you trade", press "Ask for steady.nametag.eth's fee" | "Agents can ask directly. Each live fleet agent's ENS record points to this MCP endpoint. A fee quote for steady: *TRUSTED*, *five hundred*, read from the hook just now." | The MCP answer, live |
| 2:36–2:58 | The town at `/`: "Enter the town", talk to the merchant at the trading cart, send the no-name swap, close the panel and watch the agent reach the knight at the gate (the block's wait is cut); then the lock-up | "The site's front door is a town, and every agent that walks through its gate is a chain event. That one is the swap I just sent; the knight is the hook, and he stamps one percent. In the lock-up, the blocked agent's swap reverts, checked live. Other visitors walk it with you, off chain." | The same hook events, played as a town; the quests the visitor's own swaps finish |
| 2:58–3:22 | Landing page top (go to `/classic`): the door and its three rules | "Simulated over forty runs, Nametag's LPs beat a plain point-three pool in thirty-nine, because strangers pay one percent, and win back a third of their loss to an informed trader once it is blocked, unless it rotates names. A flat one-percent pool earns LPs more still. Nametag gives some of that up to discount proven agents, and whether that brings more flow is untested. It's all in the README." | The simulation's numbers, including where Nametag loses, from the README and docs/PROOF.md ("The LP simulation") |
| 3:22–3:46 | The door, then the footer (End key): "What is a stand-in" | "One percent for strangers, an earned discount for proven agents, a revert for agents that hurt LPs. The tokens, our liquidity, the mover and the fleet are labelled stand-ins, and identity is free on Sepolia, so a blocked agent can return under a new name. The rest is live." | The stand-ins, named on the page |

Where the spoken numbers come from:
- the fee tiers: the hook's parameters, which the page reads from Sepolia and `node scripts/check-proof.mjs` compares
- sniper's two toxic grades, its score of −6 and its block: docs/PROOF.md, "The block"
- steady-2's score, grades, allowance and tier: `/api/agent`, read on the day (see "Before recording")
- the VERIFIED swap: docs/PROOF.md's tier table, `steady` selling 300 ntUSD at 3,000 (0.30%)
- the simulation: the README section "What the LP gets", written by `scripts/sim-report.mjs` from `sim/results.jsonl`
  - "thirty-nine" of forty is 20 of 20 runs with ±2% news plus 19 of 20 with ±1% news, against the static pool: the total is in the README's opening list, and each half in docs/PROOF.md, "The LP simulation" ("±2% news" and "±1% news").
  - "because strangers pay one percent": the gain is the arbitrageur's and the anonymous trader's rows, which pay 1.00% instead of 0.30%.
  - "a third" is the informed agent's LP row with ±2% news: −479 ntUSD a run in the static pool against −303 in the Nametag pool (47% with ±1% news). The gain is fees, not a smaller loss to price moves: the agent paid 86 ntUSD a run in the static pool and 260 in the Nametag pool, where it pays 1.00% once blocked.
  - "unless it rotates names": in `nametag-rotate`, where the informed agent takes a new name after each block, the LPs lose −478 ntUSD a run, the same as the static pool's −479.
  - "earns LPs more" is the flat pool, ahead of Nametag in 20 of 20 runs in both settings, because it charges the honest agents 1.00% where Nametag charges them 0.30% or 0.05%.
  - "untested": the simulation holds the flow fixed, so it cannot show whether cheaper fees for named agents bring more of their trades to the pool (README, "What the LP gets").
- The no-name swap's LP fee on the receipt is that swap's own. Most of the pool's total LP income on chain came from `mover`'s scripted 1.00% swaps (docs/PROOF.md), so the script does not quote the total.

## Fallback if the network fails while recording

If a demo-swap button is off, or Sepolia is slow:
- For beats 1 and 3, show the latest no-name and steady rows in the app's Live tab (filter "Swaps"). Then open them on Etherscan.
- For beats 1 to 4, the tier table in docs/PROOF.md links one recorded swap per tier on Etherscan.

Say on camera that these are recorded swaps, and when they ran.
