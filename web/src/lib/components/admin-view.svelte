<script lang="ts">
  import { type Atlas, loadAtlas } from "#lib/atlas.ts";
  import type { Account, StoredAnswer } from "#lib/backend.ts";
  import Button from "#lib/components/button.svelte";
  import ConsensusCompare from "#lib/components/consensus-compare.svelte";
  import GroupMap from "#lib/components/group-map.svelte";
  import PaintView from "#lib/components/paint-view.svelte";
  import ResultsView from "#lib/components/results-view.svelte";
  import Segmented from "#lib/components/segmented.svelte";
  import { defaultOptions } from "#lib/consensus.ts";
  import {
    deleteDraft,
    deleteTest,
    readTest,
    TEST_COUNTS,
    testDraftKey,
    writeTest,
  } from "#lib/drafts.ts";
  import { decodeAssignment, STATES_MAP } from "#lib/maps.ts";
  import { backend } from "#lib/session.svelte.ts";
  import { combinedAnswers, type TestAnswer } from "#lib/state-answers.ts";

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

  let atlas = $state.raw<Atlas | null>(null);
  let answers = $state.raw<StoredAnswer[] | null>(null);
  let tab = $state<"results" | "answers">("results");
  let shownCount = $state(PAGE_SIZE);
  let failure = $state("");
  let painting = $state(false);
  let paintedCount = $state(0);
  // Kept only on this device.
  let test = $state.raw<TestAnswer | null>(null);
  $effect.pre(() => {
    test = readTest(account.uid, "states");
  });
  let options = $state(defaultOptions("states"));

  function mapFailed(error: unknown): void {
    console.warn("atlas", error);
    failure = "The map couldn't load. Reload to try again.";
    onready?.();
  }

  $effect(() => {
    loadAtlas()
      .then((loaded) => {
        atlas = loaded;
      })
      .catch(mapFailed);
  });

  $effect(() => {
    backend
      .answers()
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

  const combined = $derived(answers && combinedAnswers(answers, test));
  const drawing = $derived(atlas && ({ kind: "states", atlas } as const));
  const testMap = $derived(
    test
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
      deleteDraft(testDraftKey(account.uid, "states"));
      painting = false;
    },
    onback: () => {
      painting = false;
    },
  });

  /** Keep a test, a new painting or counting as more or fewer answers. */
  function keepTest(kept: TestAnswer): void {
    writeTest(account.uid, "states", kept);
    test = kept;
  }

  function removeTest(): void {
    deleteTest(account.uid, "states");
    test = null;
  }

  const dayFormat = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeZone: "UTC",
  });
</script>

<!-- On a phone on its side or a very small one, painting gives the title's
     line to the map. -->
<h1
  class="text-xl font-extrabold tracking-tight sm:text-2xl {painting
    ? "short:sr-only cramped:sr-only"
    : ""}"
>
  {#if painting}
    <!-- Empty until its number of colors is known. -->
    {paintedCount > 0
      ? `Paint the states into ${paintedCount} regions`
      : "\u00a0"}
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

{#if painting}
  <PaintView {account} test={testPainting} bind:colorCount={paintedCount} />
{:else}
  <div class="flex flex-wrap items-center gap-3">
    <Button
      variant="secondary"
      size="small"
      onclick={() => {
        paintedCount = 0;
        painting = true;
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
            () => test?.countsAs ?? 1,
            (countsAs) => test && keepTest({ ...test, countsAs })
          }
        />
        <span class="text-sm font-semibold max-sm:hidden">answers</span>
      </div>
    {/if}
    <Segmented
      label="Show"
      choices={[
        ["results", "Results"],
        ["answers", "All answers"],
      ]}
      bind:value={tab}
    />
  </div>

  {#if failure}
    <p class="text-sm text-danger" role="alert">{failure}</p>
  {:else if !atlas || !answers || !combined}
    <!-- Blank until drawn: the splash covers it on a full page load. -->
  {:else if tab === "answers"}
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
    <!-- A newly painted test starts the results over. -->
    {#key `${test?.colorCount} ${test?.assignment}`}
      {#if drawing}
        {#if testMap}
          <ConsensusCompare
            {drawing}
            answers={combined}
            mine={testMap}
            test
            {options}
          />
        {/if}
        <ResultsView
          {drawing}
          answers={combined}
          admin
          mine={testMap}
          {test}
          bind:options
          {onready}
        />
      {/if}
    {/key}
  {/if}
{/if}
