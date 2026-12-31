/** Which map an answer paints. */
export type VariantId = "states" | "counties" | "points";

/**
 * One way to paint the US, with its own answers: one vote per Google account
 * in each.
 */
export interface Variant {
  /** Its id, which also keeps its answers apart from the others'. */
  id: VariantId;
  /** What the admin page calls it. */
  label: string;
  /** What painting it into so many regions is called. */
  paintTitle: (regionCount: number) => string;
  /** Appended to a Google id before hashing it into its voter key. */
  voterSuffix: string;
  /**
   * Whether only admins may see it, to try on the admin page, and nobody may
   * answer it, admins included. `adminOnly` in `firebase/firestore.rules`
   * must list the same maps.
   */
  adminOnly: boolean;
}

/**
 * The 50 states, the map everyone paints. Its suffix predates the other
 * variants, and the rules hash the same text: changing it forgets who has
 * voted.
 */
export const STATES_VARIANT: Variant = {
  id: "states",
  label: "States",
  paintTitle: (regionCount) => `Paint the states into ${regionCount} regions`,
  voterSuffix: ":regionally-voter",
  adminOnly: false,
};

/** Every county, painted with a brush. */
export const COUNTIES_VARIANT: Variant = {
  id: "counties",
  label: "Counties",
  paintTitle: (regionCount) => `Brush the counties into ${regionCount} regions`,
  voterSuffix: ":regionally-voter:counties",
  adminOnly: true,
};

/** Colored points that blend into regions, whatever the states. */
export const POINTS_VARIANT: Variant = {
  id: "points",
  label: "Points",
  paintTitle: (regionCount) =>
    `Color the map into ${regionCount} regions with points`,
  voterSuffix: ":regionally-voter:points",
  adminOnly: true,
};

/** Every variant, in the order the admin page lists them. */
export const VARIANTS: readonly Variant[] = [
  STATES_VARIANT,
  COUNTIES_VARIANT,
  POINTS_VARIANT,
];
