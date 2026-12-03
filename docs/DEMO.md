# Demo plan

Target length **3:45** (allowed window 3:30–3:50; the event accepts 2:00–4:00). The consequence (a fee charged by who is swapping) appears in the first 60 seconds. One refusal is shown. It ends on a link anyone can verify. Beats follow SPEC section 7; the spoken lines get written after module 3, from real transactions.

## Recording rules

| Rule | Value | Check before upload |
|---|---|---|
| Length | 3:30–3:50 | `ffprobe` duration (command below) |
| Resolution | 1920×1080, 30 fps; never below 1280×720 | `ffprobe` width and height |
| Audio | the founder's own voice, recorded live. No music bed, no stingers, no synthetic voiceover | one audio stream; listen through once |
| Speed | real time, no speed-up | waits are cut, never sped up |
| Capture | screen recording on the computer, not a phone filming a screen | — |
| Where | uploaded to ETHGlobal with the submission | the submission page plays it |

```
ffprobe -v error -show_entries format=duration:stream=codec_type,width,height,r_frame_rate -of compact demo.mp4
```

## Beats

| Time | On screen | Said (outline) | Proof shown |
|---|---|---|---|
| 0:00–0:15 | Title, one sentence | LPs lose money to traders who know more than they do. Agents now have names. Can a name carry a price, earned in this pool? | — |
| 0:15–0:55 | Live page feed, then the explorer | `steady.<parent>.eth` swaps at 0.05%; an anonymous bot swaps the same size at 1.00%. Same pool, two fees, and the LP fee counter rises by each | two swap tx links, LP fee counter |
| 0:55–1:50 | ENS app record, then the explorer | `sniper` trades one block before `mover`. As each window closes its trades grade toxic, its `nametag.score` falls and its allowance is clawed back. Its next identity swap reverts `AgentBlocked` | `Graded` events, the ENS record, the decoded revert |
| 1:50–2:25 | ENS app subtree | The keeper prunes `sniper` and regrows the fleet from its best agent: `steady-2` appears under the same parent and enrolls at `PROBATION` | `Enrolled` event, the new subname's records |
| 2:25–3:00 | One chart | On the same simulated flow: LP net result in a static 0.30% pool vs the Nametag pool, the fees the honest agent saved, and the false-toxic rate | method in docs/PROOF.md |
| 3:00–3:30 | Live page in a fresh browser with no wallet, then a wallet; MCP call | Anyone can try it from the link. No wallet: "swap as `steady`" sends a real swap and shows the fee charged. With a wallet: claim a subname, enroll, swap. Another agent asks the MCP endpoint for a quote | the demo swap's tx link, the visitor's tx links, the MCP response |
| 3:30–3:45 | PROOF.md | What is real, what is a stand-in, where to verify | PROOF.md link |

## Fallback if the network fails while recording

Show the recorded demo run instead: its transaction links in docs/PROOF.md and the read-only feed, which reads past events. Say on camera that the run is recorded, and when it ran.
