<script lang="ts">
  import { compute } from "../analysis/client";
  import type { ComputedResult } from "../analysis/engine";
  import type { Progress } from "../analysis/progress";
  import type { Method } from "../analysis/run";
  import { type Atlas, shapesFor } from "../atlas";
  import type { StoredAnswer } from "../backend";
  import {
    MAX_COLORS,
    MIN_COLORS,
    STATES_MAP,
    WEIGHT_KIND_IDS,
    type WeightKind,
    weightLabel,
  } from "../maps";
  import { groupFill } from "../palette";
  import Card from "./card.svelte";
  import GroupMap from "./group-map.svelte";
  import ProgressBar from "./progress-bar.svelte";
  import Segmented from "./segmented.svelte";

  let {
    atlas,
    answers,
    admin = false,
    onready,
  }: {
    /** Projected shapes. */
    atlas: Atlas;
    /** Every answer. */
    answers: readonly StoredAnswer[];
    /** Whether to offer the fast method and the group-size choice. */
    admin?: boolean;
    /** Called once its first content is drawn, or has failed to load. */
    onready?: () => void;
  } = $props();

  const map = STATES_MAP;
  // Only numbers of regions someone has painted: past the most colors any
  // answer used, a result would be the method's guess, not anyone's view.
  const mostColors = $derived(
    Math.min(
      MAX_COLORS,
      Math.max(0, ...answers.map(({ assignment }) => new Set(assignment).size)),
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
  let working = $state(true);
  let progress = $state.raw<Progress | null>(null);
  let groupCount = $state(4);
  let weightKind = $state<WeightKind>("count");
  let method = $state<Method>("exact");
  // Admins only: list near-identical splits apart, or each with its best.
  let nearIdentical = $state<"apart" | "grouped">("apart");
  // Index of the way shown on the big map; the best when results arrive.
  let selected = $state(0);
  let shownCard: HTMLElement | undefined = $state();
  let failure = $state("");

  $effect(() => {
    if (groupCount > mostColors) groupCount = Math.max(MIN_COLORS, mostColors);
  });

  // Everything is worked out in the analysis worker, which keeps what it
  // has built between requests; only the latest request's answer is shown.
  $effect(() => {
    const request = {
      mapId: map.id,
      answers: answers.map(({ id, assignment }) => ({ id, assignment })),
      weightKind,
      groupCount,
      method,
      groupTies: admin && nearIdentical === "grouped",
    };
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
    compute(request, (latest) => {
      if (live) progress = latest;
    })
      .then((computed) => {
        if (!live) return;
        result = computed;
        resultGroupCount = request.groupCount;
        selected = 0;
      })
      .catch((error) => {
        console.warn("results", error);
        if (live) {
          failure = "Results couldn't be worked out. Reload to try again.";
        }
      })
      .finally(() => {
        if (live) working = false;
        onready?.();
      });
    return () => {
      live = false;
    };
  });

  const ways = $derived(result?.ways ?? []);
  const shown = $derived(ways[selected]);
  const grouped = $derived(
    admin && nearIdentical === "grouped" ? result?.ties : undefined,
  );
  // The splits offered to pick from: each group's best, or every one.
  const listed = $derived(
    grouped ??
      ways.map((_, index) => ({
        leader: index,
        ties: [] as number[],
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
  const shownName = $derived(
    selected === 0
      ? `Best split into ${resultGroupCount} regions`
      : `Option ${selected + 1} for ${resultGroupCount} regions`,
  );
  const contestedNames = $derived(
    shownGroup
      ? new Intl.ListFormat("en-US").format(
          shapesFor(map, atlas)
            .filter((_, piece) => shownGroup.options[piece].length > 1)
            .map(({ name }) => name),
        )
      : "",
  );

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
      bind:value={method}
    />
    <Segmented
      label="Near-identical splits"
      choices={[
        ["apart", "Apart"],
        ["grouped", "Grouped"],
      ]}
      bind:value={nearIdentical}
    />
    <Segmented
      label="Group size by"
      choices={WEIGHT_KIND_IDS.map(
        (kind) => [kind, weightLabel(kind)] as const,
      )}
      bind:value={weightKind}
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
              From {result.answerCount.toLocaleString()}
              {result.answerCount === 1 ? "answer" : "answers"}
            </p>
          </div>
          <div class="w-full max-w-[calc((100dvh-14rem)*1.6)] self-center">
            <GroupMap
              {map}
              {atlas}
              labels={shown.labels}
              options={shownGroup?.leader === selected
                ? shownGroup.options
                : undefined}
              label={shownName}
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
                  : `A near-identical split of option ${shownGroup.leader + 1}.`}
              </p>
              <button
                type="button"
                class="h-8 rounded-full bg-surface-muted px-3 text-sm font-semibold text-text hover:bg-surface-hover"
                onclick={() =>
                  (selected =
                    shownMembers[
                      (shownMembers.indexOf(selected) + 1) % shownMembers.length
                    ])}
              >
                Next of {shownMembers.length}
              </button>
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
            The best splits found, best first. Tap one to show it above. Colors
            are only labels, and they don't match the colors you painted with.
            Each split reuses the first one's colors where it can, so a color
            usually marks about the same region.
          </p>
        </div>
        <ol
          class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3"
          data-testid="ways"
        >
          {#each listed as group (group.leader)}
            {@const index = group.leader}
            {@const active =
              selected === index || group.ties.includes(selected)}
            <li>
              <button
                type="button"
                class="flex w-full flex-col gap-1.5 rounded-xl p-2 text-left {active
                  ? "bg-accent-soft ring-2 ring-accent"
                  : "bg-surface-muted hover:bg-surface-hover"}"
                aria-pressed={active}
                onclick={() => choose(index)}
              >
                <span class="flex justify-between text-sm font-bold">
                  {index + 1}
                  {#if group.ties.length > 0}
                    <span class="font-normal text-muted">
                      +{group.ties.length}
                    </span>
                  {/if}
                </span>
                <GroupMap
                  {map}
                  {atlas}
                  labels={result.ways[index].labels}
                  options={group.options}
                  label="Option {index + 1} for {resultGroupCount} regions"
                />
              </button>
            </li>
          {/each}
        </ol>
      </Card>
    {/if}
  </div>
</div>
