import countyStats from "./data/county-stats.json";

/** A state (or DC) as `us-atlas` and the Census number it. */
export interface StateInfo {
  /** Two-digit FIPS code. */
  fips: string;
  /** Lower-case postal code. */
  postal: string;
  /** Full name. */
  name: string;
}

/** Every state `us-atlas` draws, plus DC. */
export const STATES: readonly StateInfo[] = [
  ["01", "al", "Alabama"],
  ["02", "ak", "Alaska"],
  ["04", "az", "Arizona"],
  ["05", "ar", "Arkansas"],
  ["06", "ca", "California"],
  ["08", "co", "Colorado"],
  ["09", "ct", "Connecticut"],
  ["10", "de", "Delaware"],
  ["11", "dc", "District of Columbia"],
  ["12", "fl", "Florida"],
  ["13", "ga", "Georgia"],
  ["15", "hi", "Hawaii"],
  ["16", "id", "Idaho"],
  ["17", "il", "Illinois"],
  ["18", "in", "Indiana"],
  ["19", "ia", "Iowa"],
  ["20", "ks", "Kansas"],
  ["21", "ky", "Kentucky"],
  ["22", "la", "Louisiana"],
  ["23", "me", "Maine"],
  ["24", "md", "Maryland"],
  ["25", "ma", "Massachusetts"],
  ["26", "mi", "Michigan"],
  ["27", "mn", "Minnesota"],
  ["28", "ms", "Mississippi"],
  ["29", "mo", "Missouri"],
  ["30", "mt", "Montana"],
  ["31", "ne", "Nebraska"],
  ["32", "nv", "Nevada"],
  ["33", "nh", "New Hampshire"],
  ["34", "nj", "New Jersey"],
  ["35", "nm", "New Mexico"],
  ["36", "ny", "New York"],
  ["37", "nc", "North Carolina"],
  ["38", "nd", "North Dakota"],
  ["39", "oh", "Ohio"],
  ["40", "ok", "Oklahoma"],
  ["41", "or", "Oregon"],
  ["42", "pa", "Pennsylvania"],
  ["44", "ri", "Rhode Island"],
  ["45", "sc", "South Carolina"],
  ["46", "sd", "South Dakota"],
  ["47", "tn", "Tennessee"],
  ["48", "tx", "Texas"],
  ["49", "ut", "Utah"],
  ["50", "vt", "Vermont"],
  ["51", "va", "Virginia"],
  ["53", "wa", "Washington"],
  ["54", "wv", "West Virginia"],
  ["55", "wi", "Wisconsin"],
  ["56", "wy", "Wyoming"],
].map(([fips, postal, name]) => ({ fips, postal, name }));

/** State by two-digit FIPS code. */
export const STATE_BY_FIPS: ReadonlyMap<string, StateInfo> = new Map(
  STATES.map((state) => [state.fips, state]),
);

/** What a map's pieces are. */
export type PieceKind = "states";

/** The map people paint: the whole US, one piece per state. */
export interface MapInfo {
  /** What its pieces are, which is also its id. */
  id: PieceKind;
  /** What the page calls it. */
  name: string;
  /** What one piece is called, singular. */
  pieceName: string;
  /** The map's pieces' FIPS ids, sorted: the order answers are stored in. */
  pieceIds: readonly string[];
}

/** Every county's [land area in square meters, population], by FIPS id. */
const STATS = countyStats.counties as unknown as Record<
  string,
  [number, number]
>;

/**
 * Every county `us-atlas` 3.0.1 draws, sorted by FIPS id: the states' land
 * area and population are their counties' sums.
 */
export const ALL_COUNTY_IDS: readonly string[] = Object.keys(STATS).sort();

/** DC's FIPS code. */
export const DC_FIPS = "11";
/** Maryland's FIPS code: on the states map, DC is part of Maryland. */
export const MARYLAND_FIPS = "24";

/** The states-map piece a county is part of: its state, or Maryland for DC. */
export function statePieceOf(countyFips: string): string {
  const state = countyFips.slice(0, 2);
  return state === DC_FIPS ? MARYLAND_FIPS : state;
}

/** The 50 states' FIPS codes, sorted; DC is part of Maryland. */
export const STATE_IDS: readonly string[] = STATES.map(
  (state) => state.fips,
).filter((fips) => fips !== DC_FIPS);

/** The map whose pieces are the 50 states. */
export const STATES_MAP: MapInfo = {
  id: "states",
  name: "States",
  pieceName: "state",
  pieceIds: STATE_IDS,
};

/** Every map: just the states. */
export const MAPS: readonly MapInfo[] = [STATES_MAP];

/** The map with this id, if there is one. */
export function mapById(id: string): MapInfo | undefined {
  return MAPS.find((map) => map.id === id);
}

/** Fewest colors anyone is given. */
export const MIN_COLORS = 2;
/** Most colors anyone is given. */
export const MAX_COLORS = 7;

/** A random number of colors, from `MIN_COLORS` to `MAX_COLORS`. */
export function randomColorCount(random: () => number = Math.random): number {
  return MIN_COLORS + Math.floor(random() * (MAX_COLORS - MIN_COLORS + 1));
}

/** What a piece's share of a group is measured in. */
export type WeightKind = "count" | "area" | "population";

/** Every weighting, in the order the page lists them. */
export const WEIGHT_KIND_IDS: readonly WeightKind[] = [
  "count",
  "area",
  "population",
];

/** What the page calls a weighting. */
export function weightLabel(kind: WeightKind): string {
  if (kind === "count") {
    return "States";
  } else {
    return kind === "area" ? "Land area" : "Population";
  }
}

/**
 * Land area and population of a county, or of a state (its counties summed,
 * and DC's in Maryland's).
 */
function pieceStats(fips: string): [number, number] {
  if (fips.length === 5) {
    return STATS[fips] ?? [0, 0];
  } else {
    let landArea = 0;
    let population = 0;
    for (const county of ALL_COUNTY_IDS) {
      if (statePieceOf(county) === fips) {
        const [area, people] = STATS[county];
        landArea += area;
        population += people;
      }
    }
    return [landArea, population];
  }
}

/** Weight per piece, in the order given. */
export function pieceWeights(
  pieceIds: readonly string[],
  kind: WeightKind,
): Float64Array {
  return Float64Array.from(pieceIds, (fips) => {
    if (kind === "count") {
      return 1;
    } else {
      const [landArea, population] = pieceStats(fips);
      return kind === "area" ? landArea : population;
    }
  });
}

/**
 * An answer as stored: one digit per piece, the piece's color, in the map's
 * `pieceIds` order. Every piece must be painted.
 */
export function encodeAssignment(colors: ArrayLike<number>): string {
  let encoded = "";
  for (let index = 0; index < colors.length; index++) {
    const color = colors[index];
    if (!Number.isInteger(color) || color < 0 || color >= MAX_COLORS) {
      throw new Error(`piece ${index} has no color`);
    }
    encoded += String(color);
  }
  return encoded;
}

/** The colors of a stored answer, one per piece of its map. */
export function decodeAssignment(encoded: string): Int8Array {
  return Int8Array.from(encoded, (digit) => digit.charCodeAt(0) - 48);
}
