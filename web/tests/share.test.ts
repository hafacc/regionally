import { beforeAll, describe, expect, it } from "bun:test";
import { randomInt, seededRandom } from "../src/lib/analysis/random";
import { readOwnAnswer, writeOwnAnswer } from "../src/lib/drafts";
import { STATES_MAP } from "../src/lib/maps";
import {
  compareMaps,
  decodeShare,
  encodeShare,
  mergedAgreement,
  readShareHash,
  regionCount,
} from "../src/lib/share";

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

/** A number in as many base64 characters as a map with `groupCount` colors. */
function base64Of(value: bigint, groupCount: number): string {
  const length = encodeShare({
    groupCount,
    labels: new Int8Array(STATE_COUNT),
  }).length;
  const bytes = Buffer.from(value.toString(16).padStart(48, "0"), "hex");
  return bytes.toString("base64url").slice(-length);
}

/** The most states matched over every way to merge `more` into `fewer`. */
function triedMerges(more: Int8Array, fewer: Int8Array): number {
  const moreCount = new Set(more).size;
  const fewerCount = new Set(fewer).size;
  let best = 0;
  for (let code = 0; code < fewerCount ** moreCount; code++) {
    const target = Array.from(
      { length: moreCount },
      (_, group) => Math.floor(code / fewerCount ** group) % fewerCount,
    );
    if (new Set(target).size < fewerCount) continue;
    const matched = more.reduce(
      (sum, group, state) => sum + (target[group] === fewer[state] ? 1 : 0),
      0,
    );
    best = Math.max(best, matched);
  }
  return best;
}

describe("mergedAgreement", () => {
  it("pairs as many regions one to one", () => {
    for (let count = 1; count <= 7; count++) {
      const mine = randomGrouping(count, count);
      const other = randomGrouping(count, count + 100);
      expect(mergedAgreement(mine, other)).toEqual({
        mineRegions: count,
        otherRegions: count,
        agree: compareMaps(mine, other, count).agree,
      });
    }
  });

  it("matches every state of a map whose regions were only split", () => {
    const whole = randomGrouping(3, 5);
    const split = whole.map((group, state) =>
      group === 0 && state % 2 === 1
        ? 3
        : group === 1 && state > 25
          ? 4
          : group,
    );
    expect(mergedAgreement(whole, split)).toEqual({
      mineRegions: 3,
      otherRegions: 5,
      agree: STATE_COUNT,
    });
    expect(mergedAgreement(split, whole)).toEqual({
      mineRegions: 5,
      otherRegions: 3,
      agree: STATE_COUNT,
    });
  });

  it("gives each region of the other map at least one", () => {
    // All but one state of the second are in one region, so merging freely
    // would match 11; some region of the first has to take the other.
    const more = Int8Array.from({ length: 12 }, (_, state) => state % 3);
    const fewer = Int8Array.from(more, (_, state) => (state === 11 ? 1 : 0));
    expect(mergedAgreement(more, fewer).agree).toBe(4 + 4 + 1);
  });

  it("counts the regions used, whatever their numbers", () => {
    const mine = Int8Array.from([0, 0, 5, 5]);
    const other = Int8Array.from([6, 6, 2, 3]);
    expect(mergedAgreement(mine, other)).toEqual({
      mineRegions: 2,
      otherRegions: 3,
      agree: 4,
    });
  });

  it("finds the best of every merge, the same both ways round", () => {
    for (let more = 1; more <= 5; more++) {
      for (let fewer = 1; fewer <= more; fewer++) {
        for (let seed = 1; seed <= 5; seed++) {
          const large = randomGrouping(more, seed).slice(0, 14);
          const small = randomGrouping(fewer, seed + 50).slice(0, 14);
          const { agree } = mergedAgreement(large, small);
          expect(agree).toBe(triedMerges(large, small));
          expect(mergedAgreement(small, large).agree).toBe(agree);
        }
      }
    }
  });
});

describe("share codes", () => {
  it("round-trip any painted map, shorter for fewer colors", () => {
    for (const [index, length] of [9, 14, 17, 20, 22, 24].entries()) {
      const groupCount = index + 2;
      for (const labels of [
        randomGrouping(groupCount, 2),
        new Int8Array(STATE_COUNT).with(-1, 1),
        new Int8Array(STATE_COUNT).fill(groupCount - 1).with(0, 0),
      ]) {
        const code = encodeShare({ groupCount, labels });
        expect(code).toMatch(/^[\w-]+$/);
        expect(code).toHaveLength(length);
        expect(decodeShare(code)).toEqual({ groupCount, labels });
      }
    }
  });

  it("are the states' colors as one number in base64", () => {
    const labels = new Int8Array(STATE_COUNT);
    labels.set([1, 0, 0, 0, 1], STATE_COUNT - 5);
    // 1 * 2^4 + 1 is R.
    expect(encodeShare({ groupCount: 2, labels })).toBe("AAAAAAAAR");
    // 1 * 7^4 + 1 is 37 * 64 + 34.
    expect(encodeShare({ groupCount: 7, labels })).toBe(`${"A".repeat(22)}li`);
  });

  it("read a map that leaves a color out, as an early answer may", () => {
    const painted = {
      groupCount: 5,
      labels: Int8Array.from({ length: STATE_COUNT }, (_, index) => index % 4),
    };
    expect(decodeShare(encodeShare(painted))).toEqual(painted);
    expect(regionCount(painted)).toBe(4);
    writeOwnAnswer("early", STATES_MAP, painted);
    expect(readOwnAnswer("early", STATES_MAP)).toEqual(painted);
    // Both ways around: the color left out matches nothing.
    const whole = randomGrouping(5, 4);
    const toWhole = compareMaps(painted.labels, whole, 5);
    expect(toWhole.differing).toHaveLength(STATE_COUNT - toWhole.agree);
    expect(compareMaps(whole, painted.labels, 5).agree).toBe(toWhole.agree);
    expect(compareMaps(painted.labels, painted.labels, 5).agree).toBe(
      STATE_COUNT,
    );
  });

  it("read a broken address as no map", () => {
    const code = encodeShare({ groupCount: 4, labels: randomGrouping(4, 2) });
    expect(readShareHash(`#${code}`)).not.toBeNull();
    expect(readShareHash(`#${code.slice(0, -1)}%`)).toBeNull();
    expect(readShareHash("")).toBeNull();
  });

  it("are refused when they aren't a whole painted map", () => {
    expect(decodeShare(`${"A".repeat(16)}B`)).not.toBeNull();
    for (const length of [0, 1, 8, 10, 16, 18, 23, 25, 26])
      expect(decodeShare("A".repeat(length))).toBeNull();
    // Characters of other base64s, and the digits links used to hold.
    for (const character of ["+", "/", "=", " ", "é"])
      expect(decodeShare(`${"A".repeat(16)}${character}`)).toBeNull();
    expect(decodeShare(`4-${"0123".repeat(12)}01`)).toBeNull();
    // The largest map with two regions, the one-color map after it, then one
    // more than there are.
    for (const groupCount of [2, 3, 4, 5, 6, 7]) {
      const limit = BigInt(groupCount) ** BigInt(STATE_COUNT);
      expect(decodeShare(base64Of(limit - 2n, groupCount))).not.toBeNull();
      expect(decodeShare(base64Of(limit - 1n, groupCount))).toBeNull();
      expect(decodeShare(base64Of(limit, groupCount))).toBeNull();
      expect(decodeShare(base64Of(0n, groupCount))).toBeNull();
    }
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
