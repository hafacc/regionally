import type { Account, Backend } from "./backend";

/**
 * Submit an account's answer, and say whether it was saved or refused
 * because the account had already answered. The reply can be lost once an
 * answer is saved, and sending it again is then refused, so an account that
 * has voted counts as saved when this very answer is among them. Rejects if
 * the account still hasn't voted.
 */
export async function submitAnswer(
  backend: Backend,
  account: Account,
  colorCount: number,
  assignment: string,
): Promise<"saved" | "refused"> {
  try {
    await backend.submit(account, colorCount, assignment);
    return "saved";
  } catch (error) {
    console.warn("submit", error);
    const status = await backend.status(account).catch(() => null);
    if (!status?.voted) throw error;
    const answers = await backend.answers().catch(() => []);
    return answers.some(
      (answer) =>
        answer.colorCount === colorCount && answer.assignment === assignment,
    )
      ? "saved"
      : "refused";
  }
}
