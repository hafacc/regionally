import type {
  ComputedResult,
  ComputeRequest,
  WorkerAnswer,
} from "./analysis/engine";
import type { PointsLossKind } from "./analysis/point-consensus";
import type { StoredAnswer } from "./backend";
import { MAX_COLORS, MIN_COLORS, type WeightKind } from "./maps";
import type { MapPoint } from "./points";
import type { TestAnswer } from "./state-answers";
import type { VariantId } from "./variants";

/** Every number of regions the daily run works out, 2 to 7. */
export const STORED_GROUP_COUNTS: readonly number[] = Array.from(
  { length: MAX_COLORS - MIN_COLORS + 1 },
  (_, index) => MIN_COLORS + index,
);

/** The points' default loss, the one the daily run uses. */
export const DEFAULT_POINTS_LOSS: PointsLossKind = "absolute";

/**
 * How many times the points' search can start over with each loss, all of
 * them in the daily run; the map kept is the best of the tries made. Each
 * starts first from points all over the land. The absolute loss's then
 * starts from the answer closest to them all, with colors past k folded in.
 * The squared loss's starts twice from each of the hashed sample's first four
 * answers: as it is, folded too, and from a point where each of its own is,
 * colored afresh.
 */
export const ALL_TRIES: Readonly<Record<PointsLossKind, number>> = {
  absolute: 2,
  squared: 9,
};

/**
 * What a map's results group sizes by unless an admin changes it: the
 * states each count the same; counties count by land area, since equal
 * counties would let Texas's 254 outweigh Alaska.
 */
export function defaultWeightKind(variantId: VariantId): WeightKind {
  return variantId === "states" ? "count" : "area";
}

/** How the states' or counties' results are worked out. */
export type ResultsOptions = Required<
  Pick<ComputeRequest, "method" | "weightKind" | "lossKind" | "nearbyMoves">
>;

/**
 * Every option at its default: the exact method on the default weighting and
 * loss, and on the counties each move kept to nearby regions.
 */
export function defaultOptions(
  variantId: "states" | "counties",
): ResultsOptions {
  return {
    method: "exact",
    weightKind: defaultWeightKind(variantId),
    lossKind: "information",
    nearbyMoves: variantId !== "states",
  };
}

/**
 * The request the states' or counties' results make with every option at
 * its default, which the daily run makes too, near-identical ways apart.
 */
export function defaultRequest(
  variantId: "states" | "counties",
  groupCount: number,
  answers: readonly WorkerAnswer[],
): Omit<ComputeRequest, "requestId"> {
  return {
    mapId: variantId,
    answers,
    groupCount,
    groupTies: false,
    ...defaultOptions(variantId),
  };
}

/** One way as stored: a group digit per piece, and its loss. */
export interface StoredWay {
  /** Group per piece, one digit each, in the map's `pieceIds` order. */
  labels: string;
  /** Mean exact loss against the answers. */
  loss: number;
}

/** What every stored result keeps about the run that made it. */
interface StoredRun {
  /** How many answers it was worked out from. */
  answerCount: number;
  /** How many of those the search read: the hashed sample. */
  sampleSize: number;
  /** When it was worked out, in milliseconds since the epoch. */
  computedAt: number;
  /** The analysis code's version, a hash of the code that worked it out. */
  version: string;
  /** How long it took, in milliseconds. */
  millis: number;
}

/** The states' or counties' stored result for one number of regions. */
export interface StoredWays extends StoredRun {
  /** Marks it apart from the points'. */
  kind: "ways";
  /** The ways found, lowest loss first, groups renamed to match the first. */
  ways: StoredWay[];
}

/** The points' stored result for one number of colors. */
export interface StoredPoints extends StoredRun {
  /** Marks it apart from the states' and counties'. */
  kind: "points";
  /** The consensus's points, where the search put them. */
  points: MapPoint[];
  /** Its mean loss against the answers. */
  loss: number;
}

/** A map's consensus for one number of regions, as the daily run stores it. */
export type StoredConsensus = StoredWays | StoredPoints;

/** What a consensus run did with one map. */
export interface MapReport {
  /** Which map. */
  variantId: VariantId;
  /** Worked out and stored, left as it was, or failed. */
  status: "computed" | "unchanged" | "no answers" | "failed";
  /** How many answers it had. */
  answerCount: number;
  /** Wall-clock seconds from its first number of regions starting to its results being stored. */
  seconds: number;
  /** Why it failed, when it did. */
  error?: string;
}

/** What a consensus run did with each map, for the admin who ran it: "states: computed, 30 answers". */
export function describeReports(reports: readonly MapReport[]): string {
  return reports
    .map(({ variantId, status, answerCount, error }) =>
      status === "failed"
        ? `${variantId}: failed (${error ?? "no reason given"})`
        : `${variantId}: ${status}, ${answerCount.toLocaleString("en-US")} ${answerCount === 1 ? "answer" : "answers"}`,
    )
    .join("; ");
}

/** Where a map's stored consensus for `groupCount` regions is kept. */
export function consensusPath(
  variantId: VariantId,
  groupCount: number,
): string {
  return `variants/${variantId}/consensus/${groupCount}`;
}

/** A finite number at or above `least`, or null. */
function numberAtLeast(value: unknown, least: number): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= least
    ? value
    : null;
}

/** Milliseconds from a number or a Firestore `Timestamp`, or null. */
function millisOf(value: unknown): number | null {
  if (typeof value === "number") {
    return numberAtLeast(value, 0);
  } else if (
    typeof value === "object" &&
    value !== null &&
    "toMillis" in value &&
    typeof value.toMillis === "function"
  ) {
    return numberAtLeast(value.toMillis(), 0);
  } else {
    return null;
  }
}

/**
 * A stored result as read from Firestore or `localStorage`, for a map with
 * `pieceCount` pieces (none for the points) and `groupCount` regions; null
 * when it doesn't have that shape.
 */
export function readStoredConsensus(
  data: unknown,
  groupCount: number,
  pieceCount?: number,
): StoredConsensus | null {
  if (typeof data !== "object" || data === null) return null;
  const record = data as Record<string, unknown>;
  const answerCount = numberAtLeast(record.answerCount, 1);
  const sampleSize = numberAtLeast(record.sampleSize, 1);
  const computedAt = millisOf(record.computedAt);
  const millis = numberAtLeast(record.millis, 0);
  const version = typeof record.version === "string" ? record.version : null;
  if (
    answerCount === null ||
    sampleSize === null ||
    computedAt === null ||
    millis === null ||
    version === null
  )
    return null;
  const run = { answerCount, sampleSize, computedAt, version, millis };
  if (pieceCount === undefined) {
    const loss = numberAtLeast(record.loss, 0);
    const points = Array.isArray(record.points)
      ? record.points.flatMap((point: unknown) => {
          const { x, y, color } = (point ?? {}) as Record<string, unknown>;
          return typeof x === "number" &&
            typeof y === "number" &&
            typeof color === "number" &&
            Number.isInteger(color) &&
            color >= 0 &&
            color < groupCount
            ? [{ x, y, color }]
            : [];
        })
      : [];
    return loss !== null &&
      points.length > 0 &&
      Array.isArray(record.points) &&
      points.length === record.points.length
      ? { kind: "points", points, loss, ...run }
      : null;
  } else {
    const pattern = new RegExp(`^[0-${groupCount - 1}]{${pieceCount}}$`);
    const ways = Array.isArray(record.ways)
      ? record.ways.flatMap((way: unknown) => {
          const { labels, loss } = (way ?? {}) as Record<string, unknown>;
          const parsedLoss = numberAtLeast(loss, 0);
          return typeof labels === "string" &&
            pattern.test(labels) &&
            parsedLoss !== null
            ? [{ labels, loss: parsedLoss }]
            : [];
        })
      : [];
    return ways.length > 0 &&
      Array.isArray(record.ways) &&
      ways.length === record.ways.length
      ? { kind: "ways", ways, ...run }
      : null;
  }
}

/** A stored states' or counties' result as the results page shows a computed one. */
export function waysResult(stored: StoredWays): ComputedResult {
  return {
    ways: stored.ways.map(({ labels, loss }) => ({
      labels: Int8Array.from(labels, Number),
      loss,
    })),
    answerCount: stored.answerCount,
    sampleSize: stored.sampleSize,
    millis: stored.millis,
  };
}

/** An answer as the results read it: an admin's test may count as several. */
export interface ResultsAnswer extends StoredAnswer {
  /** How many answers a test counts as; absent on real answers. */
  countsAs?: number;
}

/** What the analysis needs of the answers. */
export function forAnalysis(answers: readonly ResultsAnswer[]): WorkerAnswer[] {
  return answers.map(({ id, assignment, countsAs }) => ({
    id,
    assignment,
    countsAs,
  }));
}

/**
 * How many answers results come from, an admin's test told apart and how
 * often it counted, if more than once: "30 answers and your test, counted
 * 10 times".
 */
export function countAnswers(
  answerCount: number,
  test: TestAnswer | null,
): string {
  const others = test ? answerCount - 1 : answerCount;
  const counted = `${others.toLocaleString("en-US")} ${others === 1 ? "answer" : "answers"}`;
  if (!test) {
    return counted;
  } else {
    const times = test.countsAs ?? 1;
    return `${counted} and your test${times > 1 ? `, counted ${times} times` : ""}`;
  }
}

/** The day a stored result was worked out, as the results page names it. */
export function updatedOn(computedAt: number): string {
  return new Date(computedAt).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}
