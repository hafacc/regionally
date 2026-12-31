import { ALL_TRIES } from "../consensus";
import type { LandAtlas } from "../land-atlas";
import { buildLandGrid } from "../land-grid";
import { decodePoints, type MapPoint } from "../points";
import type { WorkerAnswer } from "./engine";
import {
  CONSENSUS_SPACING,
  type ConsensusProblem,
  type ConsensusResult,
  closestAnswer,
  findConsensus,
  foldColors,
  landSpots,
  type Matched,
  MIN_COLOR_LAND,
  MIX_SAMPLE_SIZE,
  type MixProblem,
  matchToMine,
  type PointsLossKind,
  prepareConsensus,
  prepareMix,
  type SearchProgress,
  type SearchStarts,
  type Spots,
  spotShares,
} from "./point-consensus";
import type { Report } from "./progress";
import {
  answerHash,
  countInSample,
  type SampleEntry,
  updateSample,
} from "./sample";

/** Where the points' answers are read, built from the land's outlines. */
export function pointsLand(atlas: LandAtlas): Spots {
  return landSpots(buildLandGrid(atlas.outlines, CONSENSUS_SPACING));
}

/**
 * The steps of the absolute loss's two starts, for its progress: the answers
 * are added up, then each start removes points and moves them, the second
 * once it has compared the answers.
 */
const MEDIAN_STEPS = 6;

/** How many of `MEDIAN_STEPS` come before each start removes points. */
const MEDIAN_STEPS_BEFORE = [1, 4] as const;

/**
 * The changes after which a step of each loss's search is taken to be
 * halfway. Nobody can know how many there will be, so each fills less of the
 * bar than the last.
 */
const HALFWAY_CHANGES: Readonly<Record<PointsLossKind, number>> = {
  absolute: 20,
  squared: 80,
};

/** The share of a step taken to be done after this many of its changes. */
function shareAfter(changes: number, lossKind: PointsLossKind): number {
  return changes / (changes + HALFWAY_CHANGES[lossKind]);
}

/** What the page asks the worker to work out for the points. */
export interface PointsRequest {
  /** Marks a points request apart from the other maps'. */
  kind: "points";
  /** Echoed back on every reply. */
  requestId: number;
  /** Every saved answer, each `encodePoints`' string. */
  answers: readonly WorkerAnswer[];
  /** Number of colors, k. */
  groupCount: number;
  /** Which loss the consensus lowers; `absolute` by default. */
  lossKind?: PointsLossKind;
  /** How many times to start the search over, up to the loss's `ALL_TRIES`; 1 by default. */
  tries?: number;
  /** How many tries this is one of, for the progress; `tries` by default. */
  outOf?: number;
  /** What the fewer tries before these found, to carry on from. */
  found?: Found;
  /** The viewer's own answer, `encodePoints`' string, with `groupCount` colors, to match the consensus to. */
  mine?: string;
}

/** The best of the tries made for one k. */
export interface Found extends ConsensusResult {
  /** Tries made. */
  tries: number;
}

/** The consensus for one k, with what it was built on. */
export interface PointsComputed extends Found {
  /** Answers that parsed. */
  answerCount: number;
  /** Answers it read. */
  sampleSize: number;
  /** How long this request took, in milliseconds. */
  millis: number;
  /** How the viewer's map lines up with it, when asked. */
  matched?: Matched;
}

/**
 * The points' analysis as the worker runs it: the decoded answers, the
 * hashed sample, the answers prepared for each loss (`ConsensusProblem`,
 * `MixProblem`), and every consensus worked out so far, kept between
 * requests.
 */
export class PointsEngine {
  #answers = new Map<string, MapPoint[]>();
  // An admin's test among them, and what it counts as.
  #test: { id: string; countsAs: number } | null = null;
  #sample: SampleEntry[] = [];
  #problems = new Map<PointsLossKind, ConsensusProblem | MixProblem>();
  // Keyed by loss kind and number of colors.
  #results = new Map<string, Found>();

  /** Bring the state up to the saved answers. */
  #sync(answers: readonly WorkerAnswer[]): void {
    const incoming = new Map(
      answers.map((answer) => [answer.id, answer.countsAs]),
    );
    if (
      [...this.#answers.keys()].some((id) => !incoming.has(id)) ||
      (this.#test && incoming.get(this.#test.id) !== this.#test.countsAs)
    ) {
      this.#answers = new Map();
      this.#test = null;
      this.#sample = [];
      this.#problems.clear();
      this.#results.clear();
    }
    const added: SampleEntry[] = [];
    for (const answer of answers) {
      if (this.#answers.has(answer.id)) continue;
      const points = decodePoints(answer.assignment);
      if (!points) continue;
      this.#answers.set(answer.id, points);
      if (answer.countsAs !== undefined)
        this.#test = { id: answer.id, countsAs: answer.countsAs };
      added.push({
        id: answer.id,
        hash:
          answer.countsAs === undefined ? answerHash(answer.id, "points") : -1,
      });
    }
    if (added.length > 0) {
      const before = this.#sample.map((entry) => entry.id).join();
      this.#sample = updateSample(this.#sample, added);
      if (this.#sample.map((entry) => entry.id).join() !== before) {
        this.#problems.clear();
        this.#results.clear();
      }
    }
  }

  /**
   * The consensus with `groupCount` colors from every saved answer, or its
   * sample; null when no answer parses.
   */
  compute(
    spots: Spots,
    request: Omit<PointsRequest, "requestId" | "kind">,
    report: Report = () => {},
  ): Omit<PointsComputed, "millis"> | null {
    this.#sync(request.answers);
    if (this.#answers.size === 0) return null;
    const lossKind = request.lossKind ?? "absolute";
    const allTries = ALL_TRIES[lossKind];
    const tries = Math.min(request.tries ?? 1, allTries);
    const outOf = Math.min(request.outOf ?? tries, allTries);
    let problem = this.#problems.get(lossKind);
    if (!problem) {
      const sampled = this.#sampled(lossKind);
      // The test is the first of the sample.
      const firstCountsAs = this.#test
        ? countInSample(
            this.#test.countsAs,
            sampled.length - 1,
            this.#answers.size - 1,
          )
        : 1;
      const doing = "Adding up the answers";
      const steps = lossKind === "absolute" ? MEDIAN_STEPS : outOf + 1;
      let added = 0;
      report({ doing, done: 0 });
      const onAnswer = () => {
        added++;
        report({ doing, done: added / sampled.length / steps });
      };
      problem =
        lossKind === "absolute"
          ? prepareMix(spots, sampled, onAnswer, firstCountsAs)
          : prepareConsensus(spots, sampled, onAnswer, firstCountsAs);
      this.#problems.set(lossKind, problem);
    }
    const { groupCount } = request;
    const key = `${lossKind}-${groupCount}`;
    let best = this.#results.get(key);
    if (request.found && request.found.tries > (best?.tries ?? 0)) {
      best = request.found;
      this.#results.set(key, best);
    }
    for (let tried = best?.tries ?? 0; tried < tries; tried++) {
      let start: SearchStarts | null;
      let onProgress: (progress: SearchProgress) => void;
      if (problem.kind === "absolute") {
        const reportStep = (step: number, doing: string, done = 0) =>
          report({
            doing: `Start ${tried + 1} of ${allTries}. ${doing}`,
            done: (MEDIAN_STEPS_BEFORE[tried] + step + done) / MEDIAN_STEPS,
          });
        start = this.#medianStart(tried, problem, groupCount, (done) =>
          reportStep(-1, "Comparing the answers", done),
        );
        let removed = 0;
        onProgress = ({ changes, removing }) => {
          if (removing) removed = changes;
          reportStep(
            removing ? 0 : 1,
            `${removing ? "Removing" : "Moving"} points: change ${changes.toLocaleString("en-US")}`,
            shareAfter(changes - (removing ? 0 : removed), lossKind),
          );
        };
      } else {
        start = this.#meanStart(tried, groupCount);
        const which = outOf > 1 ? `Try ${tried + 1} of ${outOf}. ` : "";
        onProgress = ({ changes }) =>
          report({
            doing: `${which}Placing points: change ${changes.toLocaleString("en-US")}`,
            done: (1 + tried + shareAfter(changes, lossKind)) / (outOf + 1),
          });
      }
      if (!start) continue;
      const found = findConsensus(problem, groupCount, onProgress, start);
      if (!found) continue;
      best = {
        ...(best && best.loss <= found.loss ? best : found),
        tries: tried + 1,
      };
      this.#results.set(key, best);
    }
    if (!best) {
      throw new Error(
        `no map found gives ${groupCount} colors ${MIN_COLOR_LAND} of the land each`,
      );
    }
    const mine = request.mine ? decodePoints(request.mine) : null;
    return {
      points: best.points,
      loss: best.loss,
      tries: Math.max(tries, best.tries),
      answerCount: this.#answers.size,
      sampleSize: problem.answerCount,
      matched: mine
        ? matchToMine(
            spots.weights,
            spotShares(spots, best.points),
            spotShares(spots, mine),
            groupCount,
          )
        : undefined,
    };
  }

  /** The sample's answers that a loss reads, an admin's test first. */
  #sampled(lossKind: PointsLossKind): MapPoint[][] {
    return this.#sample
      .slice(0, lossKind === "absolute" ? MIX_SAMPLE_SIZE : undefined)
      .map((entry) => this.#answers.get(entry.id) as MapPoint[]);
  }

  /**
   * Where the absolute loss's search starts, counted from 0: points all over
   * the land, then the answer closest to them all, telling `onRead` the share
   * of them compared.
   */
  #medianStart(
    tried: number,
    problem: MixProblem,
    groupCount: number,
    onRead: (done: number) => void,
  ): SearchStarts {
    if (tried === 0) {
      return { dense: true };
    } else {
      const answers = this.#sampled("absolute");
      let read = 0;
      onRead(0);
      const closest = closestAnswer(problem, answers, groupCount, () => {
        read++;
        onRead(read / answers.length);
      });
      return { dense: false, starts: [closest] };
    }
  }

  /** Where the squared loss's try starts from, counted from 0; null once there are no more answers. */
  #meanStart(tried: number, groupCount: number): SearchStarts | null {
    if (tried === 0) {
      // It also does well growing from a point in each part (`startFrom`
      // fills in the parts), and it's quick.
      return { dense: true, starts: [[]] };
    } else {
      const entry = this.#sample[(tried - 1) >> 1];
      if (!entry) return null;
      const points = foldColors(
        this.#answers.get(entry.id) as MapPoint[],
        groupCount,
      );
      return tried % 2 === 1
        ? { dense: false, starts: [points] }
        : { dense: false, placeStarts: [points] };
    }
  }
}
