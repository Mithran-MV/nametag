# Agent rules (published copy)

These are the rules the coding agent loaded at the start of every build session. They are published for the event's rule on spec-driven work: "include all spec files, prompts, and planning artifacts". The spec and the plan they point to are [SPEC.md](../SPEC.md) and [docs/BUILD_PLAN.md](BUILD_PLAN.md). The decisions are in [docs/decisions/](decisions/), and every module's independent review is in [docs/REVIEWS.md](REVIEWS.md).

What this copy changes:
- Part 1 is `AGENTS.md`, word for word. The local rules file pulled it in with `@AGENTS.md`.
- Part 2 is the local `CLAUDE.md`. The server's address, access and layout, and two local paths, are redacted.
- Both files stayed local during the build, which is why their text says "local only".

The prompts are not in this repo. They were logged for the first session only, until 05:46 IST on 4 December 2026.

---

# Part 1: AGENTS.md

## Agent rules for Nametag

Shared rules for every coding agent in this repo. Read this file first, then SPEC.md and docs/HANDOFF.md.
SPEC.md is the source of truth for the protocol, data layouts and interfaces. If anything here disagrees with SPEC.md, SPEC wins: flag the conflict.

## Always

- Work on one module at a time, from docs/BUILD_PLAN.md. Read only the SPEC sections the module names.
- In parallel work, use your own git worktree and branch. Never edit files another session owns.
- Commit small and often: `module-N: what changed`. Never force-push, never rewrite history, never squash a day into one commit.
- Stage explicit paths only. Never stage `.env`, keys, `*.local.md` or prompt logs; local-only tool files are excluded in `.git/info/exclude`.
- No co-author or tool-attribution trailers in commits or PR bodies.
- Run the module's tests and `node scripts/check-secrets.mjs` before every commit.
- Read current docs before using an unfamiliar SDK; never invent an API call. Record versions in docs/FACTS.md.
- Trace every task to a beat of the demo (docs/DEMO.md). If it serves no beat, stop and ask.
- Label every claim Verified (you ran it), Read from source, or Open. Never claim something works unless you ran it.

## Money safety

- Do not retry an unknown payment, mint, transfer or device command blindly. Look up its state first.
- "Unknown", a timeout or a missing receipt is not success. Show success only after the receipt and the balance change are confirmed.
- One owner per device, wallet and nonce sequence. Two writers with the same key cause conflicting state.
- Agent wallets get hard per-call and per-day limits in code or on chain, never only in a prompt.
- Testnet only unless the founder says otherwise in writing. Never spend real money, write to mainnet, publish somewhere new, or delete a branch, repo or deployment without asking.
- Mandatory tests must actually run: zero tests, or all skipped, is not a pass.

## Never

- Never read, search for, print, log or commit credentials, private keys, mnemonics or authenticated RPC URLs. If a secret is missing, mark the task blocked and say which one.
- Never replace a real component with a mock to get past a blocker. Stop, log it in docs/PROBLEM_LOG.md, and tell the founder. Only labelled stand-ins listed in SPEC.md are allowed.
- Never make a design decision that belongs to the founder (scope, partners, spending). Write the options as a proposed ADR. Exception: while "Autopilot" in CLAUDE.md is on, take the recommended option for design and in-plan scope choices, and record it as an accepted ADR. Partners and spending still need the founder.
- Never put prize amounts, targeted tracks or the names of AI tools in any file that gets pushed.

---

# Part 2: CLAUDE.md (redacted)


## Nametag (ETHGlobal Agentic Markets)

This file is local only (gitignored). Load these on demand, not every session:
- `SPEC.md`: protocol, layouts, interfaces, trust assumptions. SPEC wins over this file.
- `docs/BUILD_PLAN.md`: modules, done-when checks, model and effort per module, what can run in parallel.
- `docs/HANDOFF.md`: read at the start of each module, append at the end.
- `docs/REVIEWS.md`: the review log. `docs/PROOF.md`: what judges can verify.
- `PRIZES.local.md`: targeted prizes, their clauses verbatim, the one rule sentence, gate results. Local only.

## Project rules (check at the end of EVERY task)

| # | Rule | Check |
|---|---|---|
| R1 | **Auditable public repo.** A stranger can build and run it from the README. Pinned versions. No secrets in git | `node scripts/check-secrets.mjs` and `node <hackathon-kit>/tools/check-public.mjs` pass. `.env.example` exists. README has a Quickstart |
| R2 | **Proper, timely commits.** One small commit per finished task, pushed the same day. `module-N: what changed`. No AI trailers | `git log --format='%h %ad %s' --date=iso -15`; `git status` clean |
| R3 | **Review after every task.** A hostile review (fresh context) logged in `docs/REVIEWS.md` with the real commit hash | Every finished module has an entry; `git cat-file -t <hash>` |
| R4 | **The one rule.** The Uniswap v4 hook's fee, set from the swapper's ENS agent identity and its pool-graded record, moves money from unverified or toxic flow to the pool's LPs, and reverts swaps from blocked agents (whose ENS subnames are then pruned). Every swap runs this | The demo shows, on Sepolia: one swap at each fee tier with the LP fee earned, one `AgentBlocked` revert, and the score mirrored in the agent's ENS record |
| R5 | **Real web3, no mocks.** Real contracts on a public testnet with verified source; real partner calls; only stand-ins listed in SPEC §Stand-ins, labelled in the README | rule-checker mock grep; deployments file addresses have code |
| R6 | **Scope.** Only the partners and features in SPEC.md. Every feature serves a demo beat. Three features at most at the midpoint | Feature-cut question before building anything new |

**Never replace a real component with a mock to get past a blocker.** Stop, log it in docs/PROBLEM_LOG.md, tell the founder.

**Hackathon rule.** Built from scratch during ETHGlobal Agentic Markets. Before the start time only planning and config docs may exist: no app, contract or service code.

## Invariants

1. Secrets live only in `.env` (gitignored) and deploy secrets. Never log them; redact RPC URLs from errors.
2. Addresses live in the deployments file. Nothing hardcodes an address.
3. Amounts are integers in base units with the token's decimals written next to them.
4. The refusal path is real: the contract or server says no, and the demo shows it.
5. Honest claims: state limits in PROOF.md before judges find them.

## Working rules

- One module per session: `/clear`, then read docs/HANDOFF.md.
- Plan mode first for multi-file work: a plan of 10 bullets or fewer, approval, then code.
- Use subagents for doc research (`docs-researcher`), fact checks (`fact-verifier`) and exploration, so their output stays out of the main context.
- Model and effort per module (keep this here, not in the public BUILD_PLAN):

  | Module | Model / effort |
  |---|---|
  | SPEC, contracts, money paths, crypto, partner primitive | Opus / high (xhigh for the SPEC) |
  | Services, UI, integration | Sonnet / medium |
  | Chores: CI, formatting, README tables | Haiku / low |
- Parallel modules (BUILD_PLAN "can run in parallel"): one session per module in its own git worktree; never two sessions on the same files.
- Money paths: run `money-reviewer` before merging.
- Finish every module with `/finish-task module-N <name>`.
- `/hack-gate midpoint` at the halfway point; `/hack-gate polish` before any polish; `/hack-gate submit` before submitting.
- When compacting, preserve: the module number, files changed, test commands, open blockers.

## Autopilot (founder's standing approval, 2026-12-04)

The founder asked for the build to continue on its own with the recommended option, and will interrupt if needed. Until the founder says stop:

- **Choices:** whenever you would ask the founder to choose (design, scope inside BUILD_PLAN, order, naming, which listed fallback), take your recommended option and keep going.
  - Record the choice: an ADR marked "Accepted on autopilot", or a dated line in `PRIZES.local.md` for gate choices.
  - Say the choice in one line in your report.
- **Plans:** approve your own plan when it fits SPEC.md and BUILD_PLAN.md.
- **Gates:** run each gate when it is due. On FAIL, do the smallest listed fixes and run the gate again without asking.
- **End of module:** finish with `/finish-task`. When it reports RULE CHECK: ALL PASS and the commits are pushed, end the turn with the report. The parent session then tells the same session to continue with the next module; the app needs the founder's word to open a new session. At each module start, re-read `docs/HANDOFF.md` and that module's BUILD_PLAN row as if starting fresh.
- **Always stop and ask** in these cases, which are never auto-approved:
  1. Anything that costs money. Zero spend. **Never pick a service that asks for a card, even a free trial or a "free tier".** The founder will not add a card. Choose a card-free option instead: public RPCs, faucets without a mainnet-balance check, Sourcify for verification, and the founder's own server for hosting. If none exists, use a labelled stand-in and tell the founder.
  2. Anything only the founder can do: signing in or creating an account (explorer API key, hosting), a faucet CAPTCHA, funding a wallet, a permission prompt, entering a secret.
  3. Mainnet, a new public place (new repo, package, domain, post), deleting anything, force-push or a history rewrite.
  4. Adding or dropping a partner, or a scope change larger than BUILD_PLAN's fallbacks.
  5. A rule check that still fails after one fix round, or a blocker with no labelled stand-in in SPEC.

  When you stop, put the question first with your recommendation, and keep doing any work that does not depend on the answer.

## Hosting (founder decided 2026-12-04)

The live page, its server and the keeper run on the founder's own server, which costs nothing new and needs no card. Server address, access and layout are redacted from this public copy. The rule that mattered: touch only Nametag's own files and processes on that server, never another project's.

## Commands (fill in only after they have actually run)

```
# test:     forge test --no-match-path 'test/fork/*'   (121 local)  |  forge test --match-path 'test/fork/*' (23 fork)  |  npm run test:ts (77)  |  npm run typecheck
# deploy:   forge script script/Deploy.s.sol --rpc-url sepolia --broadcast --slow --verify   (done 2026-12-04; refuses to run twice)
# fleet:    npm run ens:setup steady sniper  |  npm run ens:setup -- --keeper  (setter grants only)  |  npm run fleet:fund
# demo:     npm run keeper   (in the background; KEEPER_EXIT_IDLE=<blocks> to exit when idle)  then  npm run agents:demo
# deployments: npm run check:deployments   (keyless)
# proof:    node scripts/check-proof.mjs   (41 checks, keyless)  |  --rerun also re-runs the sim byte for byte (~10 min)
# gas:      npm run gas   (keyless anvil fork of Sepolia, ~3 min; gas per swap vs a plain v4 pool; PROOF "Gas per swap")
# sim:      npm run sim   (forge script + scripts/sim-report.mjs; never edit the generated blocks by hand)
# secrets:  node scripts/check-secrets.mjs
# public:   node <hackathon-kit>/tools/check-public.mjs   (also runs as the git pre-push hook)
```
