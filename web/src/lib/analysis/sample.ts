/** Most answers the exact method reads per map. */
export const EXACT_SAMPLE_SIZE = 1024;

/**
 * A 53-bit hash of a string (cyrb53): fast, well mixed and the same
 * everywhere it runs. Not for secrets.
 */
export function hash53(text: string, seed = 0): number {
  let first = 0xdeadbeef ^ seed;
  let second = 0x41c6ce57 ^ seed;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    first = Math.imul(first ^ code, 2654435761);
    second = Math.imul(second ^ code, 1597334677);
  }
  first = Math.imul(first ^ (first >>> 16), 2246822507);
  first ^= Math.imul(second ^ (second >>> 13), 3266489909);
  second = Math.imul(second ^ (second >>> 16), 2246822507);
  second ^= Math.imul(first ^ (first >>> 13), 3266489909);
  return 4294967296 * (2097151 & second) + (first >>> 0);
}

/** The hash that decides whether an answer is in a map's exact sample. */
export function answerHash(id: string, mapId: string): number {
  return hash53(id + mapId);
}

/**
 * What an admin's test, asked to count as `countsAs` answers, counts as next
 * to the `read` of the `others` in a sample: the same share of the whole.
 */
export function countInSample(
  countsAs: number,
  read: number,
  others: number,
): number {
  return others > 0 ? (countsAs * read) / others : countsAs;
}

/** One answer's place in the hashed sample. */
export interface SampleEntry {
  /** The answer's id: its place in the order answers came in. */
  id: string;
  /** Its `answerHash`, or -1 for an admin's test, which is always in. */
  hash: number;
}

/**
 * The answers with the lowest hashes, at most `limit`, lowest first: the
 * exact method's deterministic sample. Adding answers changes it only when a
 * new one's hash beats the highest kept, and then by exactly that swap, so
 * results drift no more than the answers do.
 */
export function updateSample(
  current: readonly SampleEntry[],
  added: readonly SampleEntry[],
  limit = EXACT_SAMPLE_SIZE,
): SampleEntry[] {
  const seen = new Set(current.map((entry) => entry.id));
  const merged = [...current];
  for (const entry of added) {
    if (!seen.has(entry.id)) {
      seen.add(entry.id);
      merged.push(entry);
    }
  }
  merged.sort(
    (left, right) => left.hash - right.hash || (left.id < right.id ? -1 : 1),
  );
  return merged.slice(0, limit);
}
