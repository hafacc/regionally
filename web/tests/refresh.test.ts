import { expect, it } from "bun:test";
import type { Firestore } from "../../functions/node_modules/firebase-admin/lib/firestore";
import { refreshConsensus, requireSuccess } from "../../functions/src/refresh";
import { syntheticAnswers } from "../scripts/synthetic";
import { encodeRecord } from "../src/lib/backend";
import { describeReports } from "../src/lib/consensus";
import type { VariantId } from "../src/lib/variants";

/** Records of two answers to a map, as Firestore keeps them. */
function records(variantId: VariantId): string[] {
  return syntheticAnswers(variantId, 2).map(({ id, assignment }) =>
    encodeRecord({ id, colorCount: 7, assignment, day: Date.UTC(2026, 10, 1) }),
  );
}

it("a map that fails to save doesn't stop the others", async () => {
  const saved: string[] = [];
  const database = {
    doc: (path: string) => ({
      path,
      get: async () => ({ data: () => ({ records: records("states") }) }),
    }),
    collection: () => ({
      get: async () => ({
        docs: [{ id: "0", data: () => ({ records: records("counties") }) }],
      }),
    }),
    batch: () => {
      const paths: string[] = [];
      return {
        set: ({ path }: { path: string }) => paths.push(path),
        commit: async () => {
          if (paths[0].includes("states")) throw new Error("no room");
          saved.push(...paths);
        },
      };
    },
  } as unknown as Firestore;
  const reports = await refreshConsensus(database, {
    force: true,
    variantIds: ["states", "counties"],
  });
  expect(reports).toMatchObject([
    { variantId: "states", status: "failed", error: "no room" },
    { variantId: "counties", status: "computed" },
  ]);
  // By hand the admin is told; the daily run, which nobody watches, fails.
  expect(describeReports(reports)).toBe(
    "states: failed (no room); counties: computed, 2 answers",
  );
  expect(() => requireSuccess(reports)).toThrow("consensus failed for states");
  expect(() => requireSuccess(reports.slice(1))).not.toThrow();
  expect(saved).toHaveLength(6);
  expect(saved.every((path) => path.includes("counties"))).toBe(true);
}, 300_000);

it("a map that can't be read doesn't stop the others", async () => {
  const saved: string[] = [];
  const database = {
    doc: (path: string) => ({
      path,
      get: async () => {
        throw new Error("no answer");
      },
    }),
    collection: () => ({
      get: async () => ({
        docs: [{ id: "0", data: () => ({ records: records("counties") }) }],
      }),
    }),
    batch: () => ({
      set: ({ path }: { path: string }) => saved.push(path),
      commit: async () => {},
    }),
  } as unknown as Firestore;
  const reports = await refreshConsensus(database, {
    force: true,
    variantIds: ["states", "counties"],
  });
  expect(reports).toMatchObject([
    { variantId: "states", status: "failed", error: "no answer" },
    { variantId: "counties", status: "computed" },
  ]);
  expect(saved).toHaveLength(6);
  expect(saved.every((path) => path.includes("counties"))).toBe(true);
}, 300_000);
