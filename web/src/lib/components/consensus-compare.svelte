<script lang="ts">
  import { compute } from "../analysis/client";
  import type { Progress } from "../analysis/progress";
  import { shapesFor } from "../atlas";
  import {
    defaultOptions,
    defaultRequest,
    forAnalysis,
    type ResultsAnswer,
    type ResultsOptions,
    waysResult,
  } from "../consensus";
  import { COUNTIES_MAP, STATES_MAP } from "../maps";
  import { type Comparison, compareMaps, type PaintedMap } from "../share";
  import { storedResult } from "../stored-results";
  import { STATES_VARIANT } from "../variants";
  import CompareCard from "./compare-card.svelte";
  import MapImage from "./map-image.svelte";
  import type { ResultsDrawing } from "./results-view.svelte";
  import ShareButton from "./share-button.svelte";

  let {
    drawing,
    answers,
    mine,
    test = false,
    options = defaultOptions(drawing.kind),
  }: {
    /** What the maps are drawn from. */
    drawing: ResultsDrawing;
    /** Every answer. */
    answers: readonly ResultsAnswer[];
    /** The viewer's own map. */
    mine: PaintedMap;
    /** Whether the viewer's map is an admin's test, one of the answers but not to share. */
    test?: boolean;
    /** How the consensus is worked out. */
    options?: ResultsOptions;
  } = $props();

  // The state or county pointed at, on both maps.
  let named = $state<number | null>(null);

  // Most pieces named before the rest are only counted.
  const MAX_NAMED = 8;
  const pieces = $derived(drawing.kind);
  const names = $derived(
    drawing.kind === "states"
      ? shapesFor(STATES_MAP, drawing.atlas).map(({ name }) => name)
      : drawing.atlas.names,
  );
  const total = $derived(
    (drawing.kind === "states" ? STATES_MAP : COUNTIES_MAP).pieceIds.length,
  );

  // undefined: not worked out yet; null: no consensus to set beside it.
  let consensus = $state.raw<Comparison | null | undefined>(undefined);

  let working = $state(true);
  let progress = $state.raw<Progress | null>(null);

  // The daily run's stored result when there is one for these answers,
  // otherwise the same request the results open on, so the worker works it
  // out once.
  $effect(() => {
    let live = true;
    working = true;
    progress = null;
    const request = {
      ...defaultRequest(drawing.kind, mine.groupCount, forAnalysis(answers)),
      ...options,
    };
    (test
      ? Promise.resolve(null)
      : storedResult(STATES_VARIANT, mine.groupCount)
    )
      .then((stored) =>
        stored?.kind === "ways"
          ? waysResult(stored)
          : compute(request, (latest) => {
              if (live) progress = latest;
            }),
      )
      .then((result) => {
        if (!live) return;
        const best = result?.ways[0];
        consensus = best
          ? compareMaps(mine.labels, best.labels, mine.groupCount)
          : null;
      })
      .catch((error) => {
        console.warn("consensus", error);
        if (live) consensus = null;
      })
      .finally(() => {
        if (live) working = false;
      });
    return () => {
      live = false;
    };
  });

  const differingNames = $derived.by(() => {
    if (!consensus) return "";
    const differing = consensus.differing.map((piece) => names[piece]);
    // A county's name has a comma of its own.
    if (drawing.kind === "counties") {
      const rest = differing.length - MAX_NAMED;
      return `${differing.slice(0, MAX_NAMED).join("; ")}${rest > 0 ? `; and ${rest.toLocaleString("en-US")} more` : ""}`;
    }
    return differing.length <= MAX_NAMED
      ? new Intl.ListFormat("en-US").format(differing)
      : `${differing.slice(0, MAX_NAMED).join(", ")} and ${(differing.length - MAX_NAMED).toLocaleString("en-US")} more`;
  });
  const matches = $derived(
    `${test ? "Your test matches the consensus" : "Your map matches the consensus"} on all ${total.toLocaleString("en-US")} ${pieces}.`,
  );
  const agrees = $derived(
    test
      ? "Your test agrees with the consensus on"
      : "Your map agrees with the consensus on",
  );
  const share = $derived(
    `${(consensus?.agree ?? 0).toLocaleString("en-US")} of ${total.toLocaleString("en-US")}`,
  );
  const consensusCaption = $derived(
    `The consensus ${mine.groupCount} regions, in your colors`,
  );
</script>

{#snippet regionMap(labels: ArrayLike<number>, label: string)}
  <MapImage
    picture={{ ...drawing, labels }}
    {label}
    bind:named
    group="compare"
  />
{/snippet}

{#snippet mineMap()}
  {@render regionMap(mine.labels, `Your ${mine.groupCount} regions`)}
{/snippet}

{#snippet consensusMap()}
  {#if consensus}
    {@render regionMap(consensus.recolored, consensusCaption)}
  {/if}
{/snippet}

<CompareCard
  title={test
    ? "Your test next to the consensus"
    : "Your map next to the consensus"}
  mineCaption={test ? "Your test" : `Your ${mine.groupCount} regions`}
  otherCaption={consensusCaption}
  mine={mineMap}
  other={consensus ? consensusMap : consensus}
  {working}
  {progress}
>
  {#if consensus}
    <div
      class="flex flex-col gap-1 transition-opacity"
      class:opacity-50={working}
    >
      <p data-testid="agreement">
        {#if consensus.differing.length === 0}
          {matches}
        {:else}
          {agrees} <strong>{share}</strong> {pieces}.
        {/if}
      </p>
      {#if consensus.differing.length > 0}
        <p class="text-sm text-muted">Different: {differingNames}.</p>
      {/if}
    </div>
  {/if}
  {#if consensus !== undefined && !test && drawing.kind === "states"}
    <ShareButton {mine} />
  {/if}
</CompareCard>
