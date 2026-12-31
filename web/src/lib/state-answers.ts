import { geoPath } from "d3-geo";
import type { MultiPolygon, Polygon } from "geojson";
import { feature } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import { answerHash } from "./analysis/sample";
import type { StoredAnswer } from "./backend";
import { containsPoint } from "./brush";
import type { ResultsAnswer } from "./consensus";
import { outlineOf } from "./county-atlas";
import { COUNTIES_MAP, STATE_IDS, statePieceOf } from "./maps";
import { encodePoints } from "./points";
import type { VariantId } from "./variants";

/** A place on each state's land, in map units, in `STATE_IDS` order. */
export type StatePlaces = readonly (readonly [number, number])[];

let cached: Promise<StatePlaces> | null = null;

/** Load the atlas and find a place in every state once; later calls share it. */
export function loadStatePlaces(): Promise<StatePlaces> {
  cached ??= import("us-atlas/states-albers-10m.json").then((module) =>
    buildStatePlaces(module.default as unknown as Topology),
  );
  return cached;
}

/**
 * Each state's center of mass, or where that is off its land, its largest
 * piece of land's.
 */
export function buildStatePlaces(topology: Topology): StatePlaces {
  const path = geoPath();
  const { features } = feature(
    topology,
    topology.objects.states as GeometryCollection,
  );
  const geometries = new Map(
    features.map(({ id, geometry }) => [
      String(id),
      geometry as Polygon | MultiPolygon,
    ]),
  );
  return STATE_IDS.map((fips) => {
    const geometry = geometries.get(fips);
    if (!geometry) throw new Error(`no shape for ${fips}`);
    const center = path.centroid(geometry);
    if (
      geometry.type === "Polygon" ||
      containsPoint(outlineOf(geometry), ...center)
    ) {
      return center;
    } else {
      const [largest] = geometry.coordinates
        .map((coordinates): Polygon => ({ type: "Polygon", coordinates }))
        .sort((left, right) => path.area(right) - path.area(left));
      return path.centroid(largest);
    }
  });
}

const STATE_OF_COUNTY = COUNTIES_MAP.pieceIds.map((fips) =>
  STATE_IDS.indexOf(statePieceOf(fips)),
);

/**
 * A states answer as an answer to another map: on the counties, each takes
 * its state's color; on the points, each state is one point of its color.
 */
export function stateAnswerAs(
  variantId: VariantId,
  assignment: string,
  places: StatePlaces,
): string {
  if (variantId === "states") {
    return assignment;
  } else if (variantId === "counties") {
    return STATE_OF_COUNTY.map((state) => assignment[state]).join("");
  } else {
    return encodePoints(
      places.map(([x, y], state) => ({
        x,
        y,
        color: Number(assignment[state]),
      })),
    );
  }
}

/**
 * An id for a test: another for every painting and for everything it can
 * count as, since the analysis knows answers by id.
 */
export function testAnswerId(
  variantId: VariantId,
  { assignment, countsAs = 1 }: TestAnswer,
): string {
  return `test-${answerHash(assignment, variantId).toString(36)}-${countsAs}`;
}

/** A painting an admin tries out, which is never sent anywhere. */
export interface TestAnswer {
  /** How many colors it was painted with. */
  colorCount: number;
  /** The painting, as `StoredAnswer` holds one. */
  assignment: string;
  /** How many answers it counts as, one of `TEST_COUNTS`; 1 when absent. */
  countsAs?: number;
}

/** What a paint view needs to paint a test in place of a vote. */
export interface TestPainting {
  /** The painting to start from when there is no unfinished one. */
  start: TestAnswer | null;
  /** Called with the finished test. */
  onsubmit: (test: TestAnswer) => void;
  /** Called to go back to the results without it. */
  onback: () => void;
}

/**
 * Every states answer as an answer to another map, with the test, if there
 * is one, as one answer more, counted as many times as it says.
 */
export function combinedAnswers(
  variantId: VariantId,
  answers: readonly StoredAnswer[],
  test: TestAnswer | null,
  places: StatePlaces,
): ResultsAnswer[] {
  const converted = answers.map((answer) => ({
    ...answer,
    // An early answer may leave a dealt color unused.
    colorCount: new Set(answer.assignment).size,
    assignment: stateAnswerAs(variantId, answer.assignment, places),
  }));
  return test
    ? [
        ...converted,
        {
          id: testAnswerId(variantId, test),
          day: 0,
          ...test,
          countsAs: test.countsAs ?? 1,
        },
      ]
    : converted;
}
