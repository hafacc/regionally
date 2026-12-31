import type { LandGrid } from "./land-grid";
import { MAX_COLORS } from "./maps";
import { INSET_BOXES, type MapPoint, PART_IDS, partAt } from "./points";
import type { ViewBox } from "./viewport.svelte";

/** The side of the cells the renderer works the colors out on, in map units. */
export const DRAWN_SPACING = 2;

/** Red, green and blue from 0 to 255. */
export type Rgb = readonly [number, number, number];

/**
 * An sRGB color in OKLab, where mixing two colors passes through the colors
 * people see between them, rather than graying as sRGB mixing does.
 */
export function toOklab([red, green, blue]: Rgb): [number, number, number] {
  const linear = (channel: number) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const [redLight, greenLight, blueLight] = [
    linear(red),
    linear(green),
    linear(blue),
  ];
  const long = Math.cbrt(
    0.4122214708 * redLight +
      0.5363325363 * greenLight +
      0.0514459929 * blueLight,
  );
  const medium = Math.cbrt(
    0.2119034982 * redLight +
      0.6806995451 * greenLight +
      0.1073969566 * blueLight,
  );
  const short = Math.cbrt(
    0.0883024619 * redLight +
      0.2817188376 * greenLight +
      0.6299787005 * blueLight,
  );
  return [
    0.2104542553 * long + 0.793617785 * medium - 0.0040720468 * short,
    1.9779984951 * long - 2.428592205 * medium + 0.4505937099 * short,
    0.0259040371 * long + 0.7827717662 * medium - 0.808675766 * short,
  ];
}

/** sRGB from 0 to 255 for a color in OKLab, clamped to what the screen shows. */
export function fromOklab([lightness, greenRed, blueYellow]: readonly [
  number,
  number,
  number,
]): Rgb {
  const longCone =
    (lightness + 0.3963377774 * greenRed + 0.2158037573 * blueYellow) ** 3;
  const mediumCone =
    (lightness - 0.1055613458 * greenRed - 0.0638541728 * blueYellow) ** 3;
  const shortCone =
    (lightness - 0.0894841775 * greenRed - 1.291485548 * blueYellow) ** 3;
  const gamma = (linear: number) => {
    const clamped = Math.min(1, Math.max(0, linear));
    const encoded =
      clamped <= 0.0031308
        ? 12.92 * clamped
        : 1.055 * clamped ** (1 / 2.4) - 0.055;
    return encoded * 255;
  };
  return [
    gamma(
      4.0767416621 * longCone -
        3.3077115913 * mediumCone +
        0.2309699292 * shortCone,
    ),
    gamma(
      -1.2684380046 * longCone +
        2.6097574011 * mediumCone -
        0.3413193965 * shortCone,
    ),
    gamma(
      -0.0041960863 * longCone -
        0.7034186147 * mediumCone +
        1.707614701 * shortCone,
    ),
  ];
}

/**
 * The color the renderer draws for one place's color shares (`weightsAt`):
 * the group colors mixed in OKLab, or `background` where every share is 0.
 */
export function mixColors(
  weights: ArrayLike<number>,
  groups: readonly Rgb[],
  background: Rgb,
): Rgb {
  const mixed: [number, number, number] = [0, 0, 0];
  let total = 0;
  groups.forEach((group, color) => {
    const lab = toOklab(group);
    for (let channel = 0; channel < 3; channel++)
      mixed[channel] += weights[color] * lab[channel];
    total += weights[color];
  });
  return total > 0 ? fromOklab(mixed) : background;
}

/**
 * Each point's Voronoi cell among its part's points, cut to its part's land,
 * row by row of `grid`: for point `index` and row `row`, the first and last
 * column at `2 * (index * grid.rows + row)`, the first past the last where
 * the row has none; and for each point the box its cell's land fills, as
 * first column, first row, last column, last row, the first row past the
 * last when it has none. A cell nearest two points goes to the earlier one.
 */
export function voronoiRows(
  grid: LandGrid,
  points: readonly MapPoint[],
): { spans: Float32Array; boxes: Float32Array } {
  const { rows, spacing, left, top } = grid;
  const spans = new Float32Array(2 * points.length * rows);
  for (let index = 0; index < spans.length; index += 2) spans[index] = 1;
  const boxes = new Float32Array(4 * points.length);
  const across = Float64Array.from(
    points,
    (point) => (point.x - left) / spacing,
  );
  const down = Float64Array.from(points, (point) => (point.y - top) / spacing);
  const extents = landExtents(grid);
  PART_IDS.forEach((part, partIndex) => {
    const members = points.flatMap((point, index) =>
      partAt(point.x, point.y) === part ? [index] : [],
    );
    const [, firstRow, , lastRow] = grid.partBoxes[partIndex];
    for (const index of members) {
      let boxLeft = Number.POSITIVE_INFINITY;
      let boxTop = Number.POSITIVE_INFINITY;
      let boxRight = Number.NEGATIVE_INFINITY;
      let boxBottom = Number.NEGATIVE_INFINITY;
      const pointX = across[index];
      const pointY = down[index];
      const pointSquared = pointX * pointX + pointY * pointY;
      for (let row = firstRow; row <= lastRow; row++) {
        let first = extents[2 * (partIndex * rows + row)];
        let last = extents[2 * (partIndex * rows + row) + 1];
        const y = row + 0.5;
        for (const other of members) {
          if (other === index || first > last) continue;
          // Nearer `index` than `other`: 2 x (otherX - pointX) < limit, or
          // <= when `other` comes later and loses a tie.
          const step = across[other] - pointX;
          const limit =
            across[other] ** 2 +
            down[other] ** 2 -
            pointSquared -
            2 * y * (down[other] - pointY);
          const strict = other < index;
          if (step > 0) {
            const bound = limit / (2 * step) - 0.5;
            last = Math.min(
              last,
              strict ? Math.ceil(bound) - 1 : Math.floor(bound),
            );
          } else if (step < 0) {
            const bound = limit / (2 * step) - 0.5;
            first = Math.max(
              first,
              strict ? Math.floor(bound) + 1 : Math.ceil(bound),
            );
          } else if (strict ? limit <= 0 : limit < 0) {
            last = first - 1;
          }
        }
        if (first <= last) {
          spans[2 * (index * rows + row)] = first;
          spans[2 * (index * rows + row) + 1] = last;
          boxLeft = Math.min(boxLeft, first);
          boxRight = Math.max(boxRight, last);
          boxTop = Math.min(boxTop, row);
          boxBottom = Math.max(boxBottom, row);
        }
      }
      if (boxTop > boxBottom) {
        boxes.set([0, 1, 0, 0], 4 * index);
      } else {
        boxes.set([boxLeft, boxTop, boxRight, boxBottom], 4 * index);
      }
    }
  });
  return { spans, boxes };
}

const extentsCache = new WeakMap<LandGrid, Float32Array>();

/**
 * Each part's first and last land column in each row, at
 * `2 * (part * grid.rows + row)`, the first past the last where it has none.
 */
function landExtents(grid: LandGrid): Float32Array {
  let extents = extentsCache.get(grid);
  if (!extents) {
    const filled = new Float32Array(2 * PART_IDS.length * grid.rows);
    for (let index = 0; index < filled.length; index += 2) {
      filled[index] = grid.columns;
      filled[index + 1] = -1;
    }
    grid.landCells.forEach((cells, part) => {
      for (let index = 0; index < cells.length; index++) {
        const cell = cells[index];
        const column = cell % grid.columns;
        const at = 2 * (part * grid.rows + (cell - column) / grid.columns);
        filled[at] = Math.min(filled[at], column);
        filled[at + 1] = Math.max(filled[at + 1], column);
      }
    });
    extents = filled;
    extentsCache.set(grid, extents);
  }
  return extents;
}

/**
 * Each part's land cells before each column of each row: for part `part`,
 * row `row` and column `column` from 0 to `grid.columns`, the count at
 * `(part * grid.rows + row) * (grid.columns + 1) + column`.
 */
export function landPrefix(grid: LandGrid): Float32Array {
  const stride = grid.columns + 1;
  const prefix = new Float32Array(PART_IDS.length * grid.rows * stride);
  grid.landCells.forEach((cells, part) => {
    for (let index = 0; index < cells.length; index++) {
      const cell = cells[index];
      const column = cell % grid.columns;
      const row = (cell - column) / grid.columns;
      prefix[(part * grid.rows + row) * stride + column + 1] = 1;
    }
  });
  for (let line = 0; line < PART_IDS.length * grid.rows; line++) {
    for (let column = 1; column < stride; column++)
      prefix[line * stride + column] += prefix[line * stride + column - 1];
  }
  return prefix;
}

// One triangle covering the whole canvas; `share` runs 0 to 1 across the view.
const VERTEX_SHADER = `#version 300 es
in vec2 corner;
out vec2 share;
void main() {
  share = vec2(corner.x + 1.0, 1.0 - corner.y) * 0.5;
  gl_Position = vec4(corner, 0.0, 1.0);
}`;

const [, alaskaTop, alaskaRight] = INSET_BOXES.alaska;
const [hawaiiLeft, hawaiiTop, hawaiiRight] = INSET_BOXES.hawaii;
const float = (value: number) => value.toFixed(2);

// `gridShares` for one grid cell per fragment, mixed as `mixColors` does,
// into a texture as sRGB. Rather than each land cell adding itself to the
// cells it reaches, each fragment counts, for each point, the land of that
// point's Voronoi cell (`voronoiRows`) on its own side of the bisector with
// the point, row by row from the land's running counts (`landPrefix`).
// `dots` has a row per point: its x and y in grid cells, color and part, then
// the box its cell's land fills. A consensus has more points than an answer
// may, so they come as a texture, which uniforms would cap.
const SHARES_SHADER = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D dots;
uniform int pointCount;
uniform sampler2D spans;
uniform sampler2D prefix;
uniform int rows;
uniform vec3 grid;
uniform vec3 groups[${MAX_COLORS}];
uniform vec3 background;
out vec4 fragColor;
const float FAR = 1e30;
float partAt(vec2 at) {
  if (at.x < ${float(alaskaRight)} && at.y > ${float(alaskaTop)}) return 1.0;
  if (at.x >= ${float(hawaiiLeft)} && at.x < ${float(hawaiiRight)} && at.y > ${float(hawaiiTop)}) return 2.0;
  return 0.0;
}
float gamma(float linear) {
  float clamped = clamp(linear, 0.0, 1.0);
  return clamped <= 0.0031308
    ? 12.92 * clamped
    : 1.055 * pow(clamped, 1.0 / 2.4) - 0.055;
}
void main() {
  vec2 here = floor(gl_FragCoord.xy) + 0.5;
  float part = partAt(grid.xy + here * grid.z);
  int partRow = int(part + 0.5) * rows;
  float counts[${MAX_COLORS}];
  for (int color = 0; color < ${MAX_COLORS}; color++) counts[color] = 0.0;
  float total = 0.0;
  float closest = FAR;
  int closestColor = -1;
  for (int index = 0; index < pointCount; index++) {
    vec4 point = texelFetch(dots, ivec2(0, index), 0);
    if (abs(point.w - part) > 0.5) continue;
    vec2 toward = point.xy - here;
    float reach = dot(toward, toward);
    int color = int(point.z + 0.5);
    if (reach < closest) {
      closest = reach;
      closestColor = color;
    }
    vec4 box = texelFetch(dots, ivec2(1, index), 0);
    if (box.y > box.w) continue;
    // A land cell p goes to a point put here when 2 (p - here) . toward < reach.
    vec2 low = box.xy + 0.5 - here;
    vec2 high = box.zw + 0.5 - here;
    float least = 2.0 * (min(low.x * toward.x, high.x * toward.x) + min(low.y * toward.y, high.y * toward.y));
    if (least >= reach) continue;
    int lastRow = int(box.w);
    for (int row = int(box.y); row <= lastRow; row++) {
      vec2 span = texelFetch(spans, ivec2(row, index), 0).xy;
      if (span.x > span.y) continue;
      float limit = reach - 2.0 * (float(row) + 0.5 - here.y) * toward.y;
      float first = span.x;
      float last = span.y;
      if (toward.x > 0.0) {
        last = min(last, ceil(limit / (2.0 * toward.x) + here.x - 0.5) - 1.0);
      } else if (toward.x < 0.0) {
        first = max(first, floor(limit / (2.0 * toward.x) + here.x - 0.5) + 1.0);
      } else if (limit <= 0.0) {
        continue;
      }
      if (first > last) continue;
      float taken = texelFetch(prefix, ivec2(int(last) + 1, partRow + row), 0).x
        - texelFetch(prefix, ivec2(int(first), partRow + row), 0).x;
      counts[color] += taken;
      total += taken;
    }
  }
  if (closestColor < 0) {
    fragColor = vec4(background, 1.0);
    return;
  }
  vec3 mixed = vec3(0.0);
  if (total > 0.0) {
    for (int color = 0; color < ${MAX_COLORS}; color++) mixed += counts[color] * groups[color];
    mixed /= total;
  } else {
    mixed = groups[closestColor];
  }
  float longRoot = mixed.x + 0.3963377774 * mixed.y + 0.2158037573 * mixed.z;
  float mediumRoot = mixed.x - 0.1055613458 * mixed.y - 0.0638541728 * mixed.z;
  float shortRoot = mixed.x - 0.0894841775 * mixed.y - 1.291485548 * mixed.z;
  float longCone = longRoot * longRoot * longRoot;
  float mediumCone = mediumRoot * mediumRoot * mediumRoot;
  float shortCone = shortRoot * shortRoot * shortRoot;
  fragColor = vec4(
    gamma(4.0767416621 * longCone - 3.3077115913 * mediumCone + 0.2309699292 * shortCone),
    gamma(-1.2684380046 * longCone + 2.6097574011 * mediumCone - 0.3413193965 * shortCone),
    gamma(-0.0041960863 * longCone - 0.7034186147 * mediumCone + 1.707614701 * shortCone),
    1.0
  );
}`;

// The grid's colors stretched over the view, mixed linearly between cells.
const VIEW_SHADER = `#version 300 es
precision highp float;
uniform vec4 view;
uniform vec4 gridBox;
uniform sampler2D colors;
in vec2 share;
out vec4 fragColor;
void main() {
  vec2 place = view.xy + share * view.zw;
  fragColor = vec4(texture(colors, (place - gridBox.xy) / gridBox.zw).rgb, 1.0);
}`;

/** The GPU's side of the renderer, made again if the context is lost. */
interface GpuState {
  gl: WebGL2RenderingContext;
  shares: WebGLProgram;
  view: WebGLProgram;
  buffer: WebGLBuffer;
  dots: WebGLTexture;
  spans: WebGLTexture;
  prefix: WebGLTexture;
  colors: WebGLTexture;
  framebuffer: WebGLFramebuffer;
}

/**
 * Draws the colors points spread over the land with WebGL 2: the shares of
 * `gridShares` worked out by the GPU for every cell of `grid`, mixed as
 * `mixColors` does, and stretched over the view with the colors mixed
 * linearly between cell centers. Land, coasts and points are drawn over it
 * by the page.
 */
export class FieldRenderer {
  readonly #canvas: HTMLCanvasElement;
  readonly #grid: LandGrid;
  readonly #onRestore: () => void;
  #gpu: GpuState | null = null;
  // Each point as x and y in grid cells, color and part, then its cell's box.
  #dots: Float32Array = new Float32Array(0);
  #pointCount = 0;
  #spans: Float32Array = new Float32Array(0);
  #groups = new Float32Array(MAX_COLORS * 3);
  #background: Rgb = [0, 0, 0];
  // Whether the grid's colors need working out again before the next draw.
  #stale = true;

  /**
   * A renderer drawing into `canvas` the colors on `grid`; `onRestore` is
   * called when the GPU hands back a context it took away, to draw again.
   */
  constructor(
    canvas: HTMLCanvasElement,
    grid: LandGrid,
    onRestore: () => void,
  ) {
    this.#canvas = canvas;
    this.#grid = grid;
    this.#onRestore = onRestore;
    canvas.addEventListener("webglcontextlost", this.#lost);
    canvas.addEventListener("webglcontextrestored", this.#restored);
    this.setPoints([]);
    this.#start();
  }

  /** Whether the browser gave it WebGL 2. */
  get ready(): boolean {
    return this.#gpu !== null;
  }

  /** Set the group colors, in group order, and the color of land with no points. */
  setColors(groups: readonly Rgb[], background: Rgb): void {
    this.#groups.fill(0);
    groups.slice(0, MAX_COLORS).forEach((group, color) => {
      this.#groups.set(toOklab(group), color * 3);
    });
    this.#background = background;
    this.#stale = true;
  }

  /** Set the points whose colors are drawn. */
  setPoints(points: readonly MapPoint[]): void {
    const { spacing, left, top } = this.#grid;
    const { spans, boxes } = voronoiRows(this.#grid, points);
    this.#dots = new Float32Array(8 * points.length);
    points.forEach((point, index) => {
      this.#dots.set(
        [
          (point.x - left) / spacing,
          (point.y - top) / spacing,
          point.color,
          PART_IDS.indexOf(partAt(point.x, point.y)),
          ...boxes.subarray(4 * index, 4 * index + 4),
        ],
        index * 8,
      );
    });
    this.#pointCount = points.length;
    this.#spans = spans;
    this.#stale = true;
  }

  /** Draw the view `viewBox` into the canvas, which is `width` by `height` device pixels. */
  draw(viewBox: ViewBox, width: number, height: number): void {
    const gpu = this.#gpu;
    if (!gpu || gpu.gl.isContextLost()) return;
    const { gl } = gpu;
    const { columns, rows, spacing, left, top } = this.#grid;
    gl.bindBuffer(gl.ARRAY_BUFFER, gpu.buffer);
    if (this.#stale) {
      this.#stale = false;
      if (this.#pointCount > 0) {
        gl.bindTexture(gl.TEXTURE_2D, gpu.spans);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RG32F,
          rows,
          this.#pointCount,
          0,
          gl.RG,
          gl.FLOAT,
          this.#spans,
        );
        gl.bindTexture(gl.TEXTURE_2D, gpu.dots);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA32F,
          2,
          this.#pointCount,
          0,
          gl.RGBA,
          gl.FLOAT,
          this.#dots,
        );
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, gpu.framebuffer);
      gl.viewport(0, 0, columns, rows);
      gl.useProgram(gpu.shares);
      const uniform = (name: string) => gl.getUniformLocation(gpu.shares, name);
      gl.uniform1i(uniform("pointCount"), this.#pointCount);
      gl.uniform1i(uniform("rows"), rows);
      gl.uniform3f(uniform("grid"), left, top, spacing);
      gl.uniform3fv(uniform("groups"), this.#groups);
      const [red, green, blue] = this.#background;
      gl.uniform3f(uniform("background"), red / 255, green / 255, blue / 255);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, gpu.spans);
      gl.uniform1i(uniform("spans"), 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, gpu.prefix);
      gl.uniform1i(uniform("prefix"), 1);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, gpu.dots);
      gl.uniform1i(uniform("dots"), 2);
      drawTriangle(gl, gpu.shares);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    if (this.#canvas.width !== width || this.#canvas.height !== height) {
      this.#canvas.width = width;
      this.#canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
    gl.useProgram(gpu.view);
    const uniform = (name: string) => gl.getUniformLocation(gpu.view, name);
    gl.uniform4f(uniform("view"), ...viewBox);
    gl.uniform4f(
      uniform("gridBox"),
      left,
      top,
      columns * spacing,
      rows * spacing,
    );
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, gpu.colors);
    gl.uniform1i(uniform("colors"), 0);
    drawTriangle(gl, gpu.view);
  }

  /** Let go of the GPU's resources. */
  dispose(): void {
    this.#canvas.removeEventListener("webglcontextlost", this.#lost);
    this.#canvas.removeEventListener("webglcontextrestored", this.#restored);
    const gpu = this.#gpu;
    if (gpu) {
      const { gl } = gpu;
      gl.deleteBuffer(gpu.buffer);
      gl.deleteProgram(gpu.shares);
      gl.deleteProgram(gpu.view);
      for (const texture of [gpu.dots, gpu.spans, gpu.prefix, gpu.colors])
        gl.deleteTexture(texture);
      gl.deleteFramebuffer(gpu.framebuffer);
    }
    this.#gpu = null;
  }

  #lost = (event: Event): void => {
    // Asks for the context back.
    event.preventDefault();
  };

  #restored = (): void => {
    this.#start();
    this.#onRestore();
  };

  #start(): void {
    this.#gpu = null;
    this.#stale = true;
    const gl = this.#canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
    });
    if (!gl) return;
    const shares = compile(gl, SHARES_SHADER);
    const view = compile(gl, VIEW_SHADER);
    if (!shares || !view) return;
    const { columns, rows } = this.#grid;
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 3, -1, -1, 3]),
      gl.STATIC_DRAW,
    );
    const texture = (filter: number) => {
      const made = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, made);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return made;
    };
    const dots = texture(gl.NEAREST);
    const spans = texture(gl.NEAREST);
    const prefix = texture(gl.NEAREST);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.R32F,
      columns + 1,
      PART_IDS.length * rows,
      0,
      gl.RED,
      gl.FLOAT,
      landPrefix(this.#grid),
    );
    const colors = texture(gl.LINEAR);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA8,
      columns,
      rows,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      null,
    );
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      colors,
      0,
    );
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.#gpu = {
      gl,
      shares,
      view,
      buffer,
      dots,
      spans,
      prefix,
      colors,
      framebuffer,
    };
  }
}

/** Draw the triangle covering the target with `program`. */
function drawTriangle(gl: WebGL2RenderingContext, program: WebGLProgram): void {
  const corner = gl.getAttribLocation(program, "corner");
  gl.enableVertexAttribArray(corner);
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

/** A program drawing with `fragment`, or null if it doesn't compile. */
function compile(
  gl: WebGL2RenderingContext,
  fragment: string,
): WebGLProgram | null {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX_SHADER],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.warn("shader", gl.getShaderInfoLog(shader));
      return null;
    }
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.warn("program", gl.getProgramInfoLog(program));
    return null;
  } else {
    return program;
  }
}
