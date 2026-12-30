import { MediaQuery } from "svelte/reactivity";

/**
 * Whether the screen is a phone on its side, as `app.css`'s `short` variant:
 * the paint view moves its controls into rails beside the map there.
 */
export const phoneOnSide = new MediaQuery(
  "(pointer: coarse) and (max-height: 500px) and ((min-width: 640px) or (min-aspect-ratio: 4/3))",
);
