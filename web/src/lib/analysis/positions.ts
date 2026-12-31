import { type Random, seededRandom } from "./random";

/** Each piece's place in a few dimensions, row by row. */
export interface Positions {
  /** Number of pieces. */
  readonly pieceCount: number;
  /** Coordinates per piece. */
  readonly dimensions: number;
  /** `coordinates[piece * dimensions + axis]`. */
  readonly coordinates: Float64Array;
}

/**
 * `output = S input` for a block of vectors, both laid out
 * `[piece * block + vector]`, with `S` the fast method's pair summary.
 */
export type KernelProduct = (
  input: Float64Array,
  output: Float64Array,
  block: number,
) => void;

/** `KernelProduct` for a dense, row-major n-by-n matrix, read once per block. */
export function denseProduct(matrix: Float64Array): KernelProduct {
  return (input, output, block) => {
    const count = Math.round(Math.sqrt(matrix.length));
    const row = new Float64Array(block);
    for (let piece = 0; piece < count; piece++) {
      const base = piece * count;
      row.fill(0);
      for (let column = 0; column < count; column++) {
        const value = matrix[base + column];
        const columnBase = column * block;
        for (let vector = 0; vector < block; vector++) {
          row[vector] += value * input[columnBase + vector];
        }
      }
      for (let vector = 0; vector < block; vector++) {
        output[piece * block + vector] = row[vector];
      }
    }
  };
}

/**
 * Place pieces so the ones people often group together sit close: a spectral
 * embedding (kernel PCA) of the pair summary's mean matrix, given as a dense
 * matrix or as its product with vectors.
 *
 * The summary is a kernel: its entries are inner products of feature vectors
 * that hold, per answer, the piece's group scaled by that group's
 * information. Centering it on the weighted mean and taking the top
 * eigenvectors of `D^1/2 S D^1/2` (D the piece shares) gives coordinates
 * whose squared distances approximate those features' squared distances, so
 * weighted k-means on them approximates the cheap method's loss. Found by
 * subspace iteration; deterministic for a given matrix.
 */
export function spectralPositions(
  summary: Float64Array | KernelProduct,
  pieceShares: Float64Array,
  dimensions: number,
  iterations = 20,
): Positions {
  const multiply =
    summary instanceof Float64Array ? denseProduct(summary) : summary;
  const pieceCount = pieceShares.length;
  const kept = Math.max(1, Math.min(dimensions, pieceCount - 1));
  const block = Math.min(pieceCount, kept + 4);
  const roots = pieceShares.map(Math.sqrt);
  const random: Random = seededRandom(7);
  // Vectors stored one after another: vectors[vector * n + piece].
  let vectors = Float64Array.from(
    { length: block * pieceCount },
    () => random() - 0.5,
  );
  orthonormalize(vectors, block, pieceCount);
  const product = new Float64Array(block * pieceCount);
  for (let round = 0; round < iterations; round++) {
    applyKernel(multiply, pieceShares, roots, vectors, product, block);
    vectors = product.slice();
    orthonormalize(vectors, block, pieceCount);
  }
  applyKernel(multiply, pieceShares, roots, vectors, product, block);
  // Rayleigh-Ritz: the block's own small eigenproblem.
  const small = new Float64Array(block * block);
  for (let row = 0; row < block; row++) {
    for (let column = 0; column < block; column++) {
      let sum = 0;
      for (let piece = 0; piece < pieceCount; piece++) {
        sum +=
          vectors[row * pieceCount + piece] *
          product[column * pieceCount + piece];
      }
      small[row * block + column] = sum;
    }
  }
  const { values, vectors: rotation } = symmetricEigen(small, block);
  const order = Array.from({ length: block }, (_, index) => index).sort(
    (left, right) => values[right] - values[left],
  );
  const coordinates = new Float64Array(pieceCount * kept);
  for (let axis = 0; axis < kept; axis++) {
    const which = order[axis];
    const scale = Math.sqrt(Math.max(0, values[which]));
    for (let piece = 0; piece < pieceCount; piece++) {
      let value = 0;
      for (let inner = 0; inner < block; inner++) {
        value +=
          rotation[inner * block + which] * vectors[inner * pieceCount + piece];
      }
      coordinates[piece * kept + axis] =
        roots[piece] > 0 ? (scale * value) / roots[piece] : 0;
    }
  }
  return { pieceCount, dimensions: kept, coordinates };
}

/**
 * `out = K v` for each vector, with `K = D^1/2 C S C^T D^1/2` and `C = I - 1 p^T`
 * centering on the weighted mean; `S` is never centered in place, and is
 * applied once for the whole block.
 */
function applyKernel(
  multiply: KernelProduct,
  pieceShares: Float64Array,
  roots: Float64Array,
  vectors: Float64Array,
  out: Float64Array,
  block: number,
): void {
  const count = pieceShares.length;
  // centered[piece * block + vector]: u = D^1/2 v, then u - p (1^T u).
  const centered = new Float64Array(count * block);
  const totals = new Float64Array(block);
  for (let vector = 0; vector < block; vector++) {
    const offset = vector * count;
    for (let piece = 0; piece < count; piece++) {
      const value = roots[piece] * vectors[offset + piece];
      centered[piece * block + vector] = value;
      totals[vector] += value;
    }
  }
  for (let piece = 0; piece < count; piece++) {
    for (let vector = 0; vector < block; vector++) {
      centered[piece * block + vector] -= pieceShares[piece] * totals[vector];
    }
  }
  const multiplied = new Float64Array(count * block);
  multiply(centered, multiplied, block);
  const means = new Float64Array(block);
  for (let piece = 0; piece < count; piece++) {
    for (let vector = 0; vector < block; vector++) {
      means[vector] += pieceShares[piece] * multiplied[piece * block + vector];
    }
  }
  for (let vector = 0; vector < block; vector++) {
    const offset = vector * count;
    for (let piece = 0; piece < count; piece++) {
      out[offset + piece] =
        roots[piece] * (multiplied[piece * block + vector] - means[vector]);
    }
  }
}

/** Modified Gram-Schmidt on `block` vectors of length `length`, in place. */
function orthonormalize(
  vectors: Float64Array,
  block: number,
  length: number,
): void {
  for (let vector = 0; vector < block; vector++) {
    const offset = vector * length;
    for (let earlier = 0; earlier < vector; earlier++) {
      const other = earlier * length;
      let dot = 0;
      for (let index = 0; index < length; index++) {
        dot += vectors[offset + index] * vectors[other + index];
      }
      for (let index = 0; index < length; index++) {
        vectors[offset + index] -= dot * vectors[other + index];
      }
    }
    let norm = 0;
    for (let index = 0; index < length; index++) {
      norm += vectors[offset + index] ** 2;
    }
    norm = Math.sqrt(norm);
    for (let index = 0; index < length; index++) {
      vectors[offset + index] =
        norm > 1e-300 ? vectors[offset + index] / norm : 0;
    }
  }
}

/**
 * Eigenvalues and eigenvectors (as columns) of a small symmetric matrix, by
 * cyclic Jacobi rotations.
 */
export function symmetricEigen(
  input: Float64Array,
  size: number,
): { values: Float64Array; vectors: Float64Array } {
  const matrix = input.slice();
  const vectors = new Float64Array(size * size);
  for (let index = 0; index < size; index++) vectors[index * size + index] = 1;
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let row = 0; row < size; row++) {
      for (let column = row + 1; column < size; column++) {
        off += matrix[row * size + column] ** 2;
      }
    }
    if (off < 1e-24) break;
    for (let first = 0; first < size; first++) {
      for (let second = first + 1; second < size; second++) {
        const pivot = matrix[first * size + second];
        if (Math.abs(pivot) < 1e-300) continue;
        const theta =
          (matrix[second * size + second] - matrix[first * size + first]) /
          (2 * pivot);
        const tangent =
          Math.sign(theta || 1) /
          (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const cosine = 1 / Math.sqrt(tangent * tangent + 1);
        const sine = tangent * cosine;
        for (let index = 0; index < size; index++) {
          const left = matrix[index * size + first];
          const right = matrix[index * size + second];
          matrix[index * size + first] = cosine * left - sine * right;
          matrix[index * size + second] = sine * left + cosine * right;
        }
        for (let index = 0; index < size; index++) {
          const top = matrix[first * size + index];
          const bottom = matrix[second * size + index];
          matrix[first * size + index] = cosine * top - sine * bottom;
          matrix[second * size + index] = sine * top + cosine * bottom;
        }
        for (let index = 0; index < size; index++) {
          const left = vectors[index * size + first];
          const right = vectors[index * size + second];
          vectors[index * size + first] = cosine * left - sine * right;
          vectors[index * size + second] = sine * left + cosine * right;
        }
      }
    }
  }
  const values = Float64Array.from(
    { length: size },
    (_, index) => matrix[index * size + index],
  );
  return { values, vectors };
}
