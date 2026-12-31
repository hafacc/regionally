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

let colorContext: CanvasRenderingContext2D | null = null;

/** A CSS color as red, green and blue from 0 to 255, as a canvas reads it. */
export function resolveColor(color: string): [number, number, number] {
  colorContext ??= document.createElement("canvas").getContext("2d");
  if (!colorContext) return [0, 0, 0];
  colorContext.fillStyle = "#000";
  colorContext.fillStyle = color;
  const written = String(colorContext.fillStyle);
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(written);
  if (match) {
    return [
      Number.parseInt(match[1], 16),
      Number.parseInt(match[2], 16),
      Number.parseInt(match[3], 16),
    ];
  } else {
    const parts = written.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0];
    return [parts[0], parts[1], parts[2]];
  }
}
