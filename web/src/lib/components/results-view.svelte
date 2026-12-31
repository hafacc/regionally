<script lang="ts" module>
  import type { Atlas } from "../atlas";
  import type { CountyAtlas } from "../county-atlas";

  /**
   * What the results' maps are drawn from: the states, or the counties, with
   * the state lines drawn faintly.
   */
  export type ResultsDrawing =
    | { kind: "states"; atlas: Atlas }
    | { kind: "counties"; atlas: CountyAtlas };
</script>

<script lang="ts">
  import { untrack } from "svelte";
  import { compute } from "../analysis/client";
  import type { ComputedResult } from "../analysis/engine";
  import type { Progress } from "../analysis/progress";
  import { alignTo } from "../analysis/search";
  import { shapesFor } from "../atlas";
  import {
    countAnswers,
    defaultOptions,
    forAnalysis,
    type ResultsAnswer,
    type ResultsOptions,
    updatedOn,
    waysResult,
  } from "../consensus";
  import {
    COUNTIES_MAP,
    MAX_COLORS,
    MIN_COLORS,
    STATES_MAP,
    WEIGHT_KIND_IDS,
    weightLabel,
  } from "../maps";
  import { groupFill } from "../palette";
  import type { PaintedMap } from "../share";
  import type { TestAnswer } from "../state-answers";
  import { storedResult } from "../stored-results";
  import { STATES_VARIANT } from "../variants";
  import Button from "./button.svelte";
  import Card from "./card.svelte";
  import MapImage from "./map-image.svelte";
  import ProgressBar from "./progress-bar.svelte";
  import Segmented from "./segmented.svelte";

  let {
    drawing,
    answers,
    admin = false,
    mine,
    test = null,
    options = $bindable(defaultOptions(drawing.kind)),
    onready,
  }: {
    /** What the maps are drawn from. */
    drawing: ResultsDrawing;
    /** Every answer. */
    answers: readonly ResultsAnswer[];
    /** Whether to offer the options. */
    admin?: boolean;
    /** The viewer's own map, when this device kept it: opens on its number of regions, in its colors. */
    mine?: PaintedMap | null;
    /** The admin's test among the answers, which the daily run knows nothing of. */
    test?: TestAnswer | null;
    /** How the results are worked out. */
    options?: ResultsOptions;
    /** Called once its first content is drawn, or has failed to load. */
    onready?: () => void;
  } = $props();

  const states = $derived(drawing.kind === "states");
  const map = $derived(states ? STATES_MAP : COUNTIES_MAP);
  const pieceNames = $derived(
    drawing.kind === "states"
      ? shapesFor(map, drawing.atlas).map(({ name }) => name)
      : drawing.atlas.names,
  );
  // Only numbers of regions someone has painted: past the most colors any
  // answer used, a result would be the method's guess, not anyone's view.
  // The counties need every color dealt used.
  const mostColors = $derived(
    Math.min(
      MAX_COLORS,
      Math.max(
        0,
        ...answers.map(({ assignment, colorCount }) =>
          states ? new Set(assignment).size : colorCount,
        ),
      ),
    ),
  );
  const groupChoices = $derived(
    Array.from(
      { length: Math.max(0, mostColors - MIN_COLORS + 1) },
      (_, index) => [MIN_COLORS + index, String(MIN_COLORS + index)] as const,
    ),
  );

  // undefined: not worked out yet; null: no answers with two or more colors
  // yet. While a new choice
  // is worked out, the last result stays up, dimmed.
  let result = $state.raw<ComputedResult | null | undefined>(undefined);
  // The number of regions `result` is for, which trails `groupCount` while
  // a new one is worked out.
  let resultGroupCount = $state(0);
  // The test `result` counts, which trails `test` too.
  let resultTest = $state.raw<TestAnswer | null>(null);
  // When the daily run stored `result`; null when this browser worked it out.
  let updated = $state<number | null>(null);
  let working = $state(true);
  let progress = $state.raw<Progress | null>(null);
  // Opens on the viewer's number of regions; after that it's theirs to pick.
  let groupCount = $state(untrack(() => mine?.groupCount) ?? 4);
  // Admins only: list near-identical splits apart, or each with its best.
  let nearIdentical = $state<"apart" | "grouped">("apart");
  // Index of the way shown on the big map; the best when results arrive.
  let selected = $state(0);
  let shownCard: HTMLElement | undefined = $state();
  let failure = $state("");

  $effect(() => {
    if (groupCount > mostColors) groupCount = Math.max(MIN_COLORS, mostColors);
  });

  // The states' own answers with every option at its default show the daily
  // run's stored result. Anything else, or before the first run, is worked
  // out in the
  // analysis worker, which keeps what it has built between requests; only
  // the latest request's answer is shown.
  $effect(() => {
    const request = {
      mapId: drawing.kind,
      answers: forAnalysis(answers),
      groupCount,
      groupTies: nearIdentical === "grouped",
      ...options,
    };
    const asked = test;
    let live = true;
    working = true;
    progress = null;
    failure = "";
    if (groupChoices.length === 0) {
      result = null;
      working = false;
      onready?.();
      return;
    }
    const defaults = defaultOptions("states");
    const daily =
      states &&
      !test &&
      !request.groupTies &&
      request.weightKind === defaults.weightKind &&
      request.method === defaults.method &&
      request.lossKind === defaults.lossKind;
    const work = async () => {
      const stored = daily
        ? await storedResult(STATES_VARIANT, request.groupCount)
        : null;
      const next =
        stored?.kind === "ways"
          ? waysResult(stored)
          : await compute(request, (latest) => {
              if (live) progress = latest;
            });
      if (live) {
        result = next;
        updated = stored?.kind === "ways" ? stored.computedAt : null;
        resultGroupCount = request.groupCount;
        resultTest = asked;
        selected = 0;
      }
    };
    work()
      .catch((error) => {
        console.warn("results", error);
        if (live) {
          failure = "Results couldn't be worked out. Reload to try again.";
        }
      })
      .finally(() => {
        if (live) working = false;
        // With a map to show, it's ready once that is drawn.
        if (!shown) onready?.();
      });
    return () => {
      live = false;
    };
  });

  // In the viewer's own colors at their number of regions, so their map and
  // the consensus read alike.
  const inMyColors = $derived(mine?.groupCount === resultGroupCount);
  const ways = $derived(
    result && mine && inMyColors
      ? result.ways.map((way) => ({
          ...way,
          labels: alignTo(way.labels, mine.labels, resultGroupCount),
        }))
      : (result?.ways ?? []),
  );
  const shown = $derived(ways[selected]);
  const grouped = $derived(admin ? result?.ties : undefined);
  // The splits offered to pick from: each group's best, or every one.
  const listed = $derived(
    grouped ??
      ways.map((_, index) => ({
        leader: index,
        ties: [],
        options: undefined,
      })),
  );
  // The group the shown split belongs to, and every split in it.
  const shownGroup = $derived(
    grouped?.find(
      ({ leader, ties }) => leader === selected || ties.includes(selected),
    ),
  );
  const shownMembers = $derived(
    shownGroup ? [shownGroup.leader, ...shownGroup.ties] : [],
  );
  // The shown split goes by its place in the list, as does its group.
  const shownNumber = $derived(
    1 +
      (shownGroup && grouped
        ? grouped.indexOf(shownGroup)
        : listed.findIndex(({ leader }) => leader === selected)),
  );
  const shownName = $derived.by(() => {
    const version = shownMembers.indexOf(selected);
    const split =
      shownNumber === 1
        ? `Best split into ${resultGroupCount} regions`
        : `Option ${shownNumber} for ${resultGroupCount} regions`;
    return version > 0 ? `${split}, version ${version + 1}` : split;
  });
  // Named while they're few; on the counties, counted past that.
  const contestedNames = $derived.by(() => {
    if (!shownGroup) return "";
    const names = pieceNames.filter(
      (_, piece) => shownGroup.options[piece].length > 1,
    );
    return names.length <= 4 || states
      ? new Intl.ListFormat("en-US").format(names)
      : `${names.length.toLocaleString()} counties`;
  });

  function choose(index: number): void {
    selected = index;
    shownCard?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
</script>

<div class="flex flex-wrap items-center gap-x-6 gap-y-3">
  {#if groupChoices.length > 0}
    <Segmented label="Regions" choices={groupChoices} bind:value={groupCount} />
  {/if}
  {#if admin}
    <Segmented
      label="Method"
      choices={[
        ["exact", "Exact"],
        ["cheap", "Fast"],
      ]}
      bind:value={options.method}
    />
    <Segmented
      label="Near-identical splits"
      choices={[
        ["apart", "Apart"],
        ["grouped", "Grouped"],
      ]}
      bind:value={nearIdentical}
    />
    {#if !states}
      <Segmented
        label="County moves"
        choices={[
          ["anywhere", "Anywhere"],
          ["nearby", "Nearby only"],
        ]}
        bind:value={
          () => (options.nearbyMoves ? "nearby" : "anywhere"),
          (moves) => (options.nearbyMoves = moves === "nearby")
        }
      />
    {/if}
    <Segmented
      label="Small regions"
      choices={[
        ["information", "Count more"],
        ["pairs", "Count the same"],
      ]}
      bind:value={options.lossKind}
    />
    <Segmented
      label="Region size by"
      choices={WEIGHT_KIND_IDS.map(
        (kind) => [kind, weightLabel(kind, map)] as const,
      )}
      bind:value={options.weightKind}
    />
  {/if}
</div>

{#if failure}
  <p class="text-sm text-danger" role="alert">{failure}</p>
{/if}

<!-- Same gaps as the page, so wrapping doesn't move anything. -->
<div class="relative">
  {#if working}
    <ProgressBar {progress} over={Boolean(result)} onvisible={onready} />
  {/if}
  <div
    class="flex flex-col gap-3 transition-opacity sm:gap-4"
    class:opacity-50={working && result}
    aria-busy={working}
  >
    {#if result === null}
      <Card data-testid="no-answers">
        <p class="text-muted">No answers with two or more colors yet.</p>
      </Card>
    {:else if result === undefined}
      <!-- Blank until drawn: the splash covers it on a full page load. -->
    {:else if result.ways.length === 0}
      <Card>
        <p class="text-muted">No splits for these settings.</p>
      </Card>
    {:else if shown}
      <div bind:this={shownCard} class="scroll-mt-4">
        <Card class="flex flex-col gap-3">
          <div class="flex flex-wrap items-baseline justify-between gap-x-3">
            <h2 class="text-lg font-bold">
              {shownName}
            </h2>
            <p class="text-sm text-muted" data-testid="answer-count">
              {updated === null
                ? "From"
                : `Updated ${updatedOn(updated)}, from`}
              {countAnswers(result.answerCount, resultTest)}
            </p>
          </div>
          <div
            class="w-full max-w-[max(55%,calc((100dvh-14rem)*1.7))] self-center short:max-w-[max(60%,calc((100dvh-3rem)*1.7))]"
          >
            <MapImage
              picture={{
                ...drawing,
                labels: shown.labels,
                options:
                  shownGroup?.leader === selected
                    ? shownGroup.options
                    : undefined,
              }}
              label={shownName}
              onshown={onready}
            />
          </div>
          {#if shownGroup && shownMembers.length > 1}
            <div
              class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm text-muted"
              data-testid="ties"
            >
              <p>
                {shownGroup.leader === selected
                  ? `Striped: ${contestedNames} could go either way.`
                  : `Nearly identical to ${
                      shownNumber === 1
                        ? "the best split"
                        : `option ${shownNumber}`
                    }.`}
              </p>
              <Button
                variant="quiet"
                size="small"
                onclick={() =>
                  (selected =
                    shownMembers[
                      (shownMembers.indexOf(selected) + 1) % shownMembers.length
                    ])}
              >
                Next of {shownMembers.length}
              </Button>
            </div>
          {/if}
          <div class="flex flex-wrap gap-3 text-xs text-muted">
            {#each Array.from(
              { length: resultGroupCount },
              (_, group) => group,
            ) as group (group)}
              <span class="flex items-center gap-1">
                <span
                  class="h-3 w-3 rounded-sm"
                  style:background-color={groupFill(group)}
                ></span>
                Region {group + 1}
              </span>
            {/each}
          </div>
        </Card>
      </div>

      <Card class="flex flex-col gap-4">
        <div>
          <h2 class="text-lg font-bold">All splits found</h2>
          <p class="text-sm text-muted">
            The best splits found, best first. Tap one to show it above.
            {#if inMyColors}
              Colors are only labels. Each split takes your map's colors where
              it can, so a color marks about the same region as on yours.
            {:else}
              Colors are only labels, and they don't match the colors you
              painted with. Each split reuses the first one's colors where it
              can, so a color usually marks about the same region.
            {/if}
          </p>
        </div>
        <ol
          class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3"
          data-testid="ways"
        >
          {#each listed as group, place (group.leader)}
            {@const index = group.leader}
            {@const active = shownNumber === place + 1}
            <li>
              <button
                type="button"
                class="flex w-full flex-col gap-1.5 rounded-xl p-2 text-left ring-inset {active
                  ? "ring-3 ring-accent"
                  : "ring-1 ring-border hover:ring-2 hover:ring-faint"}"
                aria-pressed={active}
                onclick={() => choose(index)}
              >
                <span class="flex justify-between text-sm font-bold">
                  <span
                    class="min-w-6 rounded-full px-1.5 text-center {active
                      ? "bg-accent text-on-accent"
                      : ""}"
                  >
                    {place + 1}
                  </span>
                  {#if group.ties.length > 0}
                    <span class="font-normal text-muted">
                      +{group.ties.length}
                    </span>
                  {/if}
                </span>
                <MapImage
                  picture={{
                    ...drawing,
                    labels: ways[index].labels,
                    options: group.options,
                  }}
                  label="Option {place + 1} for {resultGroupCount} regions"
                  size="small"
                  tappable={false}
                />
              </button>
            </li>
          {/each}
        </ol>
      </Card>
    {/if}
  </div>
</div>
