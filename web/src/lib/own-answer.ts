import type { Account } from "./backend";
import { readOwnAnswer, writeOwnAnswer } from "./drafts";
import { decodeAssignment, STATES_MAP } from "./maps";
import { backend } from "./session.svelte";
import type { PaintedMap } from "./share";

/**
 * An account's submitted states map: kept on the device it was submitted from,
 * or, given before that was kept, read once from the account and kept here from
 * then on. Null when neither has one, "failed" when the account can't be read.
 */
export async function loadOwnAnswer(
  account: Account,
): Promise<PaintedMap | null | "failed"> {
  const kept = readOwnAnswer(account.uid, STATES_MAP);
  if (kept) return kept;
  try {
    const answer = await backend.ownAnswer(account);
    if (!answer) return null;
    const restored = {
      groupCount: answer.colorCount,
      labels: decodeAssignment(answer.assignment),
    };
    writeOwnAnswer(account.uid, STATES_MAP, restored);
    return restored;
  } catch (error) {
    console.warn("own answer", error);
    return "failed";
  }
}
