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
