import type { Hash } from "viem";

import type { TxCallback } from "../../agents/src/pool.ts";

import type { Step } from "./jobs.ts";

/** Helpers shared by the demo swaps (runner.ts) and the clone's trades (regrow.ts). */

/** Which way a demo swap goes: the other way from last time, or whichever way the wallet can pay for. */
export function pickDirection(last: boolean | undefined, canSell: boolean, canBuy: boolean): boolean | null {
  const prefer = last === undefined ? true : !last;
  if (prefer ? canSell : canBuy) return prefer;
  if (prefer ? canBuy : canSell) return !prefer;
  return null;
}

/**
 * Turns swap()'s transaction reports into the job's steps. A step is "sent" until its receipt says ok or
 * reverted; one with no receipt is left "sent", which the queue turns into "unknown".
 */
export function swapSteps(sent: (step: Step) => void): TxCallback {
  const steps = new Map<Hash, Step>();
  return (hash, what, state) => {
    const known = steps.get(hash);
    if (known) {
      known.status = state;
      return;
    }
    const step: Step = { what, status: state, hash };
    steps.set(hash, step);
    sent(step);
  };
}

/**
 * Whether one more trade could get an identity agent blocked: true if this trade and every one of its trades still
 * waiting to be graded all graded toxic and that took its score to the hook's floor. Someone can make a trade grade
 * toxic by moving the price the same way within its window (SPEC section 5), so the server stops trading an agent
 * before that could block it for good. `pending0` is the ntUSD (6 decimals) of its trades waiting to be graded;
 * each of the agent's trades is about `tradeAmount0`, so their number is pending0 / tradeAmount0, rounded.
 */
export function couldReachFloor(agent: { score: number; pending0: bigint }, tradeAmount0: bigint, p: { PENALTY: number; FLOOR: number }): boolean {
  const waiting = Number((agent.pending0 + tradeAmount0 / 2n) / tradeAmount0);
  return agent.score - p.PENALTY * (waiting + 1) <= p.FLOOR;
}
