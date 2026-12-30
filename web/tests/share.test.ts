import { beforeAll, describe, expect, it } from "bun:test";
import { randomInt, seededRandom } from "../src/lib/analysis/random";
import { readOwnAnswer, writeOwnAnswer } from "../src/lib/drafts";
import { STATES_MAP } from "../src/lib/maps";
import { compareMaps } from "../src/lib/share";

const STATE_COUNT = STATES_MAP.pieceIds.length;

beforeAll(() => {
  const kept = new Map<string, string>();
  globalThis.localStorage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
    clear: () => kept.clear(),
    key: (index: number) => [...kept.keys()][index] ?? null,
    get length() {
      return kept.size;
    },
  };
});

/** A random grouping of the states into `groupCount` groups, every one used. */
function randomGrouping(groupCount: number, seed: number): Int8Array {
  const random = seededRandom(seed);
  const labels = Int8Array.from({ length: STATE_COUNT }, () =>
    randomInt(random, groupCount),
  );
  for (let group = 0; group < groupCount; group++) labels[group] = group;
  return labels;
}

/** Every ordering of `0..count-1`. */
function permutations(count: number): number[][] {
  if (count === 0) return [[]];
  return permutations(count - 1).flatMap((rest) =>
    Array.from({ length: count }, (_, at) => [
      ...rest.slice(0, at),
      count - 1,
      ...rest.slice(at),
    ]),
  );
}

describe("compareMaps", () => {
  it("finds the renaming that matches the most states", () => {
    for (let groupCount = 2; groupCount <= 7; groupCount++) {
      const mine = randomGrouping(groupCount, groupCount);
      const other = randomGrouping(groupCount, 100 + groupCount);
      const best = Math.max(
        ...permutations(groupCount).map(
          (rename) =>
            mine.filter((label, index) => rename[other[index]] === label)
              .length,
        ),
      );
      const { recolored, agree, differing } = compareMaps(
        mine,
        other,
        groupCount,
      );
      expect(agree).toBe(best);
      expect(
        recolored.filter((label, index) => label === mine[index]),
      ).toHaveLength(best);
      expect(differing).toHaveLength(STATE_COUNT - best);
    }
  });

  it("matches every state of the same grouping under other names", () => {
    const mine = randomGrouping(5, 1);
    const renamed = Int8Array.from(mine, (label) => (label + 2) % 5);
    const { recolored, agree, differing } = compareMaps(mine, renamed, 5);
    expect(agree).toBe(STATE_COUNT);
    expect(recolored).toEqual(mine);
    expect(differing).toEqual([]);
  });

  it("gives the extra regions of a map with more colors ones of their own", () => {
    // 3 regions, the first two cut in two unevenly.
    const mine = Int8Array.from({ length: STATE_COUNT }, (_, state) =>
      state < 20 ? 0 : state < 40 ? 1 : 2,
    );
    const theirs = Int8Array.from(mine, (label, state) => {
      if (state < 5) return 0;
      else if (state < 20) return 4;
      else if (state < 28) return 2;
      else return label === 1 ? 3 : 1;
    });
    const { recolored, agree, differing } = compareMaps(mine, theirs, 5);
    expect(agree).toBe(15 + 12 + 10);
    expect(differing).toHaveLength(5 + 8);
    expect([recolored[5], recolored[28], recolored[40]]).toEqual([0, 1, 2]);
    expect(new Set([recolored[0], recolored[20]])).toEqual(new Set([3, 4]));

    // The other way round, each of the 3 takes the color of its larger half.
    const back = compareMaps(theirs, mine, 5);
    expect(back.agree).toBe(agree);
    expect([back.recolored[0], back.recolored[20], back.recolored[40]]).toEqual(
      [4, 3, 1],
    );
  });
});

describe("own answer", () => {
  it("is kept per account", () => {
    const painted = { groupCount: 3, labels: randomGrouping(3, 3) };
    expect(readOwnAnswer("someone", STATES_MAP)).toBeNull();
    writeOwnAnswer("someone", STATES_MAP, painted);
    expect(readOwnAnswer("someone", STATES_MAP)).toEqual(painted);
    expect(readOwnAnswer("someone-else", STATES_MAP)).toBeNull();
    // More colors than it says.
    writeOwnAnswer("someone", STATES_MAP, { ...painted, groupCount: 2 });
    expect(readOwnAnswer("someone", STATES_MAP)).toBeNull();
  });
});
