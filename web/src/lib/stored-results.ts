import type { StoredConsensus } from "./consensus";
import { backend } from "./session.svelte";
import type { Variant } from "./variants";

const kept = new Map<string, Promise<StoredConsensus | null>>();

/**
 * The consensus the daily run stored for a variant and number of regions,
 * read once per page load and shared by everything on the page that shows
 * it; null when there is none yet.
 */
export function storedResult(
  variant: Variant,
  groupCount: number,
): Promise<StoredConsensus | null> {
  const key = `${variant.id}/${groupCount}`;
  let stored = kept.get(key);
  if (!stored) {
    stored = backend.storedConsensus(variant, groupCount);
    kept.set(key, stored);
  }
  return stored;
}
