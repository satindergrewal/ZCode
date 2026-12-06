import type { GoalStatus } from "@zcode/contracts";

/**
 * The only auto-promotion gate for the plain queue. No fail-open bypass here: the verifier persists
 * the target as complete first, then shares this check with explicit passes.
 */
export function shouldAutoDrainV4QueueHead(input: {
  autoDrain: boolean;
  dispatchState: "queued" | "reserved" | "promoting";
  /** 队首正被 composer 编辑态冻结：续跑停在这里，后面的项保持顺序等待。 */
  editLocked?: boolean;
  sessionBusy: boolean;
  targetStatus: GoalStatus | null;
}): boolean {
  return (
    input.autoDrain &&
    input.dispatchState === "queued" &&
    input.editLocked !== true &&
    !input.sessionBusy &&
    (input.targetStatus === null || input.targetStatus === "complete")
  );
}
