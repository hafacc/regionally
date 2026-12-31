<script lang="ts">
  import { untrack } from "svelte";
  import { computePoints, pointsShown } from "#lib/analysis/client.ts";
  import type { PointsLossKind } from "#lib/analysis/point-consensus.ts";
  import type { PointsComputed } from "#lib/analysis/points-engine.ts";
  import type { Progress } from "#lib/analysis/progress.ts";
  import type { Atlas } from "#lib/atlas.ts";
  import Card from "#lib/components/card.svelte";
  import CompareCard from "#lib/components/compare-card.svelte";
  import MapImage from "#lib/components/map-image.svelte";
  import ProgressBar from "#lib/components/progress-bar.svelte";
  import Segmented from "#lib/components/segmented.svelte";
  import {
    ALL_TRIES,
    countAnswers,
    DEFAULT_POINTS_LOSS,
    forAnalysis,
    type ResultsAnswer,
  } from "#lib/consensus.ts";
  import type { LandAtlas } from "#lib/land-atlas.ts";
  import { MAX_COLORS, MIN_COLORS } from "#lib/maps.ts";
  import { groupFill } from "#lib/palette.ts";
  import { decodePoints, type MapPoint } from "#lib/points.ts";
  import type { TestAnswer } from "#lib/state-answers.ts";

  let {
    atlas,
    land,
    answers,
    test,
  }: {
    /** The states, for the lines between them and their names. */
    atlas: Atlas;
    /** The land to draw on. */
    land: LandAtlas;
    /** Every answer, the test among them. */
    answers: readonly ResultsAnswer[];
    /** The admin's test, if there is one. */
    test: TestAnswer | null;
  } = $props();

  // Only numbers of regions someone has painted, as for the other maps.
  const mostColors = $derived(
    Math.min(
      MAX_COLORS,
      Math.max(0, ...answers.map(({ colorCount }) => colorCount)),
    ),
  );
  const groupChoices = $derived(
    Array.from(
      { length: Math.max(0, mostColors - MIN_COLORS + 1) },
      (_, index) => [MIN_COLORS + index, String(MIN_COLORS + index)] as const,
    ),
  );
  // The number of regions `result` is for, which trails `groupCount` while
  // a new one is worked out.
  let resultGroupCount = $state(0);
  // Opens on the test's number of regions; after that it's theirs to pick.
  let groupCount = $state(untrack(() => test?.colorCount) ?? 4);
  $effect(() => {
    if (groupCount > mostColors) groupCount = Math.max(MIN_COLORS, mostColors);
  });

  // Which loss the consensus lowers.
  let lossKind = $state<PointsLossKind>(DEFAULT_POINTS_LOSS);

  // How many times Mean's search starts over; Median's always makes both its
  // starts. The best of them is the map.
  let tries = $state(1);

  /** A consensus, and its points that show, the only ones drawn. */
  interface Drawn extends PointsComputed {
    shown: MapPoint[];
  }

  /** The consensus with what to draw of it: every point if that fails. */
  async function toDraw(
    computed: PointsComputed | null,
  ): Promise<Drawn | null> {
    return (
      computed && {
        ...computed,
        shown: await pointsShown(computed.points).catch((error) => {
          console.warn("points shown", error);
          return computed.points;
        }),
      }
    );
  }

  // undefined: not worked out yet; null: no answers yet. While a new choice
  // is worked out, the last result stays up, dimmed.
  let result = $state.raw<Drawn | null | undefined>(undefined);
  // The test `result` counts, which trails `test` too.
  let resultTest = $state.raw<TestAnswer | null>(null);
  let working = $state(true);
  let progress = $state.raw<Progress | null>(null);
  // The consensus at the test's number of regions, set beside it.
  let beside = $state.raw<Drawn | null | undefined>(undefined);
  let besideWorking = $state(true);
  let besideProgress = $state.raw<Progress | null>(null);
  let failure = $state("");

  const inputs = $derived(forAnalysis(answers));
  const starts = $derived(lossKind === "absolute" ? ALL_TRIES.absolute : tries);

  // What `beside` answers, whatever number of regions is picked below.
  let besideAnswers: { inputs: unknown; lossKind: string; starts: number };

  // The picked map, then the one beside the test if that is another: they
  // share a worker. Each goes up once, when all its starts are done.
  $effect(() => {
    if (groupChoices.length === 0) {
      result = null;
      working = false;
      return;
    }
    const stopper = new AbortController();
    const { signal } = stopper;
    const asked = { test, groupCount, inputs, lossKind, starts };
    const same = asked.test?.colorCount === groupCount;
    const besideDue =
      asked.test !== null &&
      (besideAnswers?.inputs !== inputs ||
        besideAnswers.lossKind !== lossKind ||
        besideAnswers.starts !== starts);

    const workOut = async (
      regionCount: number,
      report: (latest: Progress) => void,
    ): Promise<Drawn | null> => {
      const computed = await computePoints(
        {
          answers: asked.inputs,
          groupCount: regionCount,
          lossKind: asked.lossKind,
          mine:
            asked.test?.colorCount === regionCount
              ? asked.test.assignment
              : undefined,
          tries: asked.starts,
        },
        (latest) => {
          if (!signal.aborted) report(latest);
        },
        signal,
      );
      if (!signal.aborted) report({ doing: "Drawing the map", done: 1 });
      return toDraw(computed);
    };
    const showBeside = (drawn: Drawn | null) => {
      beside = drawn;
      besideWorking = false;
      besideAnswers = asked;
    };

    const work = async () => {
      try {
        const drawn = await workOut(asked.groupCount, (latest) => {
          progress = latest;
          if (same && besideDue) besideProgress = latest;
        });
        if (signal.aborted) return;
        result = drawn;
        resultGroupCount = asked.groupCount;
        resultTest = asked.test;
        if (same && besideDue) showBeside(drawn);
      } catch (error) {
        if (signal.aborted) return;
        console.warn("results", error);
        failure = "Results couldn't be worked out. Reload to try again.";
        if (same && besideDue) showBeside(null);
      }
      working = false;
      if (!asked.test || !besideDue || same) return;
      try {
        const drawn = await workOut(asked.test.colorCount, (latest) => {
          besideProgress = latest;
        });
        if (!signal.aborted) showBeside(drawn);
      } catch (error) {
        if (signal.aborted) return;
        console.warn("consensus beside the test", error);
        showBeside(null);
      }
    };

    working = true;
    progress = null;
    failure = "";
    besideWorking = besideDue;
    if (besideDue) {
      besideProgress = same ? null : { doing: "After the map below", done: 0 };
    }
    work();
    return () => stopper.abort();
  });

  /** A consensus's points to draw, in the test's colors, as its matching says. */
  function inTheirColors({ matched, shown }: Drawn): MapPoint[] {
    const recolor = matched?.recolor;
    return recolor
      ? shown.map((point) => ({ ...point, color: recolor[point.color] }))
      : shown;
  }

  // Drawn without the points that don't show; the test itself keeps them.
  let testPoints = $state.raw<MapPoint[] | null>(null);
  const testAssignment = $derived(test?.assignment);
  $effect(() => {
    if (testAssignment === undefined) return;
    let live = true;
    testPoints = null;
    pointsShown(decodePoints(testAssignment) ?? [])
      .then((points) => {
        if (live) testPoints = points;
      })
      .catch((error) => console.warn("test points", error));
    return () => {
      live = false;
    };
  });
  const shownPoints = $derived(result ? inTheirColors(result) : []);
  const besidePoints = $derived(beside ? inTheirColors(beside) : []);
  const besideCaption = $derived(
    `The consensus ${test?.colorCount} regions, in your colors`,
  );
  // The state pointed at, on the test and the consensus beside it.
  let named = $state<number | null>(null);
  const agreement = $derived(
    beside?.matched ? Math.round(beside.matched.agreement * 100) : null,
  );
</script>

{#snippet testMap()}
  {#if testPoints}
    <MapImage
      picture={{ kind: "points", atlas, land, points: testPoints }}
      label="Your {test?.colorCount} regions"
      bind:named
      group="compare"
    />
  {:else}
    <div class="aspect-[1025/605] w-full rounded-2xl bg-surface-muted"></div>
  {/if}
{/snippet}

{#snippet besideMap()}
  <MapImage
    picture={{ kind: "points", atlas, land, points: besidePoints }}
    label={besideCaption}
    bind:named
    group="compare"
  />
{/snippet}

<!-- The consensus for the points, drawn as points and the colors between them. -->
{#if test}
  <CompareCard
    title="Your test next to the consensus"
    mineCaption="Your test"
    otherCaption={besideCaption}
    mine={testMap}
    other={beside ? besideMap : beside}
    working={besideWorking}
    progress={besideProgress}
  >
    {#if agreement !== null}
      <p
        class="transition-opacity"
        class:opacity-50={besideWorking}
        data-testid="agreement"
      >
        Your test agrees with the consensus on
        <strong>{agreement}%</strong>
        of the land.
      </p>
    {/if}
  </CompareCard>
{/if}

<div class="flex flex-wrap items-center gap-x-6 gap-y-3">
  {#if groupChoices.length > 0}
    <Segmented label="Regions" choices={groupChoices} bind:value={groupCount} />
  {/if}
  <Segmented
    label="Similarity"
    choices={[
      ["absolute", "Median"],
      ["squared", "Mean"],
    ]}
    bind:value={lossKind}
  />
  {#if lossKind === "squared"}
    <Segmented
      label="Tries"
      choices={[1, 3, 5, ALL_TRIES.squared].map(
        (count) => [count, String(count)] as const,
      )}
      bind:value={tries}
    />
  {/if}
</div>

{#if failure}
  <p class="text-sm text-danger" role="alert">{failure}</p>
{/if}

<div class="relative">
  {#if working}
    <ProgressBar {progress} over={Boolean(result)} />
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
    {:else if result}
      <Card class="flex flex-col gap-3">
        <div class="flex flex-wrap items-baseline justify-between gap-x-3">
          <h2 class="text-lg font-bold">
            Best split into {resultGroupCount} regions
          </h2>
          <p class="text-sm text-muted" data-testid="answer-count">
            From {countAnswers(result.answerCount, resultTest)}
          </p>
        </div>
        <div
          class="w-full max-w-[max(55%,calc((100dvh-14rem)*1.7))] self-center short:max-w-[max(60%,calc((100dvh-3rem)*1.7))]"
          data-testid="consensus-map"
          data-points={result.shown.length}
        >
          <MapImage
            picture={{ kind: "points", atlas, land, points: shownPoints }}
            label="Best split into {resultGroupCount} regions"
          />
        </div>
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
    {/if}
  </div>
</div>
