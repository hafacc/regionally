/** How far along a piece of analysis is. */
export interface Progress {
  /** What is being done, as the page says it. */
  doing: string;
  /**
   * The share of its steps finished, from 0 to 1, never less than was
   * reported before; null when nobody can know how many steps are left.
   */
  done: number | null;
}

/** Takes each step's progress. */
export type Report = (progress: Progress) => void;
