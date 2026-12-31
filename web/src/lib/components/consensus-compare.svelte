<script lang="ts">
  import { compute } from "../analysis/client";
  import type { Progress } from "../analysis/progress";
  import { shapesFor } from "../atlas";
  import type { StoredAnswer } from "../backend";
  import { defaultRequest, forAnalysis } from "../consensus";
  import { STATES_MAP } from "../maps";
  import { type Comparison, compareMaps, type PaintedMap } from "../share";
  import CompareCard from "./compare-card.svelte";
  import MapImage from "./map-image.svelte";
  import type { ResultsDrawing } from "./results-view.svelte";
  import ShareButton from "./share-button.svelte";

  let {
    drawing,
    answers,
    mine,
  }: {
    /** What the maps are drawn from. */
    drawing: ResultsDrawing;
    /** Every answer. */
    answers: readonly StoredAnswer[];
    /** The viewer's own map. */
    mine: PaintedMap;
  } = $props();

  // The state pointed at, on both maps.
  let named = $state<number | null>(null);

  // Most states named before the rest are only counted.
  const MAX_NAMED = 8;
  const names = $derived(
    shapesFor(STATES_MAP, drawing.atlas).map(({ name }) => name),
  );
  const total = STATES_MAP.pieceIds.length;

  // undefined: not worked out yet; null: no consensus to set beside it.
  let consensus = $state.raw<Comparison | null | undefined>(undefined);

  let working = $state(true);
  let progress = $state.raw<Progress | null>(null);

  // The same request the results open on, so the worker works it out once.
  $effect(() => {
    let live = true;
    working = true;
    progress = null;
    const request = defaultRequest(mine.groupCount, forAnalysis(answers));
    compute(request, (latest) => {
      if (live) progress = latest;
    })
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
    return differing.length <= MAX_NAMED
      ? new Intl.ListFormat("en-US").format(differing)
      : `${differing.slice(0, MAX_NAMED).join(", ")} and ${differing.length - MAX_NAMED} more`;
  });
  const share = $derived(`${consensus?.agree ?? 0} of ${total}`);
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
  title="Your map next to the consensus"
  mineCaption="Your {mine.groupCount} regions"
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
          Your map matches the consensus on all {total} states.
        {:else}
          Your map agrees with the consensus on <strong>{share}</strong> states.
        {/if}
      </p>
      {#if consensus.differing.length > 0}
        <p class="text-sm text-muted">Different: {differingNames}.</p>
      {/if}
    </div>
  {/if}
  {#if consensus !== undefined}
    <ShareButton {mine} />
  {/if}
</CompareCard>
