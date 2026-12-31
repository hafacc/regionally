/** The color value of a state or county nobody has painted yet. */
export const UNPAINTED = -1;

/** What people call each group's color, in group order. */
export const GROUP_NAMES: readonly string[] = [
  "Orange",
  "Light blue",
  "Green",
  "Yellow",
  "Blue",
  "Red",
  "Pink",
];

/** CSS fill for a group, or for an unpainted state or county. */
export function groupFill(group: number): string {
  return group < 0 ? "var(--color-unpainted)" : `var(--color-group-${group})`;
}
