<script lang="ts">
  import { type Atlas, loadAtlas } from "#lib/atlas.ts";
  import type { Account, StoredAnswer } from "#lib/backend.ts";
  import Button from "#lib/components/button.svelte";
  import ConsensusCompare from "#lib/components/consensus-compare.svelte";
  import CountyPaintView from "#lib/components/county-paint-view.svelte";
  import GroupMap from "#lib/components/group-map.svelte";
  import PaintView from "#lib/components/paint-view.svelte";
  import PointPaintView from "#lib/components/point-paint-view.svelte";
  import PointResults from "#lib/components/point-results.svelte";
  import RefreshButton from "#lib/components/refresh-button.svelte";
  import ResultsView, {
    type ResultsDrawing,
  } from "#lib/components/results-view.svelte";
  import Segmented from "#lib/components/segmented.svelte";
  import { defaultOptions } from "#lib/consensus.ts";
  import { type CountyAtlas, loadCountyAtlas } from "#lib/county-atlas.ts";
  import {
    deleteDraft,
    deleteTest,
    readTest,
    TEST_COUNTS,
    testDraftKey,
    writeTest,
  } from "#lib/drafts.ts";
  import { type LandAtlas, loadLandAtlas } from "#lib/land-atlas.ts";
  import { decodeAssignment, STATES_MAP } from "#lib/maps.ts";
  import { backend } from "#lib/session.svelte.ts";
  import {
    combinedAnswers,
    loadStatePlaces,
    type StatePlaces,
    type TestAnswer,
  } from "#lib/state-answers.ts";
  import { STATES_VARIANT, VARIANTS, type VariantId } from "#lib/variants.ts";

  let {
    account,
    onready,
  }: {
    /** The admin, whose tests this device keeps. */
    account: Account;
    /** Called once its first content is drawn, or has failed to load. */
    onready?: () => void;
  } = $props();

  /** Submissions shown at first, and added by each "Show more". */
  const PAGE_SIZE = 48;

  let input = $state<VariantId>("states");
  let atlas = $state.raw<Atlas | null>(null);
  let countyAtlas = $state.raw<CountyAtlas | null>(null);
  let land = $state.raw<LandAtlas | null>(null);
  let places = $state.raw<StatePlaces | null>(null);
  let answers = $state.raw<StoredAnswer[] | null>(null);
  let tab = $state<"results" | "answers">("results");
  let shownCount = $state(PAGE_SIZE);
  let failure = $state("");
  // The map being painted, if one is; picking another leaves it.
  let painting = $state<VariantId | null>(null);
  let paintedCount = $state(0);
  const paintingInput = $derived(
    painting === input ? VARIANTS.find(({ id }) => id === input) : undefined,
  );
  // One test per map, kept only on this device.
  let tests = $state.raw<Record<VariantId, TestAnswer | null>>({
    states: null,
    counties: null,
    points: null,
  });
  $effect.pre(() => {
    tests = {
      states: readTest(account.uid, "states"),
      counties: readTest(account.uid, "counties"),
      points: readTest(account.uid, "points"),
    };
  });
  const options = $state({
    states: defaultOptions("states"),
    counties: defaultOptions("counties"),
  });

  function mapFailed(error: unknown): void {
    console.warn("atlas", error);
    failure = "The map couldn't load. Reload to try again.";
    onready?.();
  }

  $effect(() => {
    Promise.all([loadAtlas(), loadStatePlaces()])
      .then(([loadedAtlas, loadedPlaces]) => {
        atlas = loadedAtlas;
        places = loadedPlaces;
      })
      .catch(mapFailed);
  });

  $effect(() => {
    if (input === "counties") {
      loadCountyAtlas()
        .then((loaded) => {
          countyAtlas = loaded;
        })
        .catch(mapFailed);
    } else if (input === "points") {
      loadLandAtlas()
        .then((loaded) => {
          land = loaded;
        })
        .catch(mapFailed);
    }
  });

  $effect(() => {
    backend
      .answers(STATES_VARIANT)
      .then((loaded) => {
        // Newest first.
        answers = [...loaded].sort(
          (left, right) =>
            right.day - left.day || Number(right.id) - Number(left.id),
        );
      })
      .catch((error) => {
        console.warn("answers", error);
        failure = "The answers couldn't load. Reload to try again.";
        onready?.();
      });
  });

  const test = $derived(tests[input]);
  const combined = $derived(
    answers && places ? combinedAnswers(input, answers, test, places) : null,
  );
  const drawing = $derived.by((): ResultsDrawing | null => {
    if (input === "states") {
      return atlas && { kind: "states", atlas };
    } else if (input === "counties") {
      return countyAtlas && { kind: "counties", atlas: countyAtlas };
    } else {
      return null;
    }
  });
  const testMap = $derived(
    test && input !== "points"
      ? {
          groupCount: test.colorCount,
          labels: decodeAssignment(test.assignment),
        }
      : null,
  );
  const testPainting = $derived({
    start: test,
    onsubmit: (painted: TestAnswer) => {
      keepTest({ ...painted, countsAs: test?.countsAs });
      deleteDraft(testDraftKey(account.uid, input));
      painting = null;
    },
    onback: () => {
      painting = null;
    },
  });

  /** Keep a test, a new painting or counting as more or fewer answers. */
  function keepTest(kept: TestAnswer): void {
    writeTest(account.uid, input, kept);
    tests = { ...tests, [input]: kept };
  }

  function removeTest(): void {
    deleteTest(account.uid, input);
    tests = { ...tests, [input]: null };
  }

  const dayFormat = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeZone: "UTC",
  });
</script>

<!-- On a phone, painting leaves no room for the switch: Back brings it back.
     On its side or a very small one, the title gives its line to the map, too. -->
<div
  class="flex flex-wrap items-center justify-between gap-3 {paintingInput
    ? "short:contents cramped:contents"
    : ""}"
>
  <h1
    class="text-xl font-extrabold tracking-tight sm:text-2xl {paintingInput
      ? "short:sr-only cramped:sr-only"
      : ""}"
  >
    {#if paintingInput}
      <!-- Empty until its number of colors is known. -->
      {paintedCount > 0 ? paintingInput.paintTitle(paintedCount) : "\u00a0"}
    {:else}
      Admin
      {#if answers}
        <span class="font-semibold text-muted" data-testid="submission-count"
          >{answers.length}
          {answers.length === 1 ? "answer" : "answers"}</span
        >
      {/if}
    {/if}
  </h1>
  <div class={paintingInput ? "phone:hidden" : ""}>
    <Segmented
      label="Input"
      choices={VARIANTS.map(({ id, label }) => [id, label] as const)}
      bind:value={
        () => input,
        (chosen) => {
    input = chosen;
    painting = null;
  }
      }
    />
  </div>
</div>

{#if painting === input}
  {#if input === "states"}
    <PaintView {account} test={testPainting} bind:colorCount={paintedCount} />
  {:else if input === "counties"}
    <CountyPaintView
      {account}
      test={testPainting}
      bind:colorCount={paintedCount}
    />
  {:else}
    <PointPaintView
      {account}
      test={testPainting}
      bind:colorCount={paintedCount}
    />
  {/if}
{:else}
  <div class="flex flex-wrap items-center gap-3">
    <Button
      variant="secondary"
      size="small"
      onclick={() => {
        paintedCount = 0;
        painting = input;
      }}
    >
      {test ? "Repaint the test" : "Paint a test"}
    </Button>
    {#if test}
      <Button variant="ghost" size="small" onclick={removeTest}>
        Remove the test
      </Button>
      <div class="flex flex-wrap items-center gap-2">
        <Segmented
          label="Test counts as"
          choices={TEST_COUNTS.map((count) => [count, String(count)] as const)}
          bind:value={
            () => test.countsAs ?? 1,
            (countsAs) => keepTest({ ...test, countsAs })
          }
        />
        <span class="text-sm font-semibold max-sm:hidden">answers</span>
      </div>
    {/if}
    {#if input === "states"}
      <RefreshButton />
      <Segmented
        label="Show"
        choices={[
          ["results", "Results"],
          ["answers", "All answers"],
        ]}
        bind:value={tab}
      />
    {/if}
  </div>

  {#if failure}
    <p class="text-sm text-danger" role="alert">{failure}</p>
  {:else if !atlas || !answers || !combined}
    <!-- Blank until drawn: the splash covers it on a full page load. -->
  {:else if input === "states" && tab === "answers"}
    {#if answers.length === 0}
      <p class="text-muted">No answers yet.</p>
    {/if}
    <ol
      class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4"
      data-testid="submissions"
    >
      {#each answers.slice(0, shownCount) as answer (answer.id)}
        <li class="flex flex-col gap-1.5 rounded-xl bg-surface p-2.5">
          <GroupMap
            map={STATES_MAP}
            {atlas}
            labels={decodeAssignment(answer.assignment)}
            label="An answer with {answer.colorCount} colors"
          />
          <p class="flex justify-between gap-2 text-xs text-muted">
            <span class="font-semibold text-text"
              >{answer.colorCount} colors</span
            >
            <span>{dayFormat.format(answer.day)}</span>
          </p>
        </li>
      {/each}
    </ol>
    {#if shownCount < answers.length}
      <Button
        variant="secondary"
        class="self-center"
        onclick={() => (shownCount += PAGE_SIZE)}
      >
        Show more
      </Button>
    {/if}
  {:else}
    <!-- A newly painted test or another map starts the results over. -->
    {#key `${input} ${test?.colorCount} ${test?.assignment}`}
      {#if input === "points"}
        {#if land}
          <PointResults {atlas} {land} answers={combined} {test} />
        {/if}
      {:else if drawing}
        {#if testMap}
          <ConsensusCompare
            {drawing}
            answers={combined}
            mine={testMap}
            test
            options={options[input]}
          />
        {/if}
        <ResultsView
          {drawing}
          answers={combined}
          admin
          mine={testMap}
          {test}
          bind:options={options[input]}
          {onready}
        />
      {/if}
    {/key}
  {/if}
{/if}
