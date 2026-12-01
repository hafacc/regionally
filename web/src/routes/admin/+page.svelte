<script lang="ts">
  import { type Atlas, loadAtlas } from "#lib/atlas.ts";
  import type { StoredAnswer } from "#lib/backend.ts";
  import { BASE_PATH } from "#lib/base.ts";
  import Button from "#lib/components/button.svelte";
  import GroupMap from "#lib/components/group-map.svelte";
  import ResultsView from "#lib/components/results-view.svelte";
  import Segmented from "#lib/components/segmented.svelte";
  import { decodeAssignment, STATES_MAP } from "#lib/maps.ts";
  import { backend, session, stageHome } from "#lib/session.svelte.ts";
  import { goto } from "$app/navigation";

  /** Submissions shown at first, and added by each "Show more". */
  const PAGE_SIZE = 48;

  let atlas = $state.raw<Atlas | null>(null);
  let answers = $state.raw<StoredAnswer[] | null>(null);
  let tab = $state<"results" | "answers">("results");
  let shownCount = $state(PAGE_SIZE);
  let failure = $state("");

  $effect(() => {
    loadAtlas()
      .then((loaded) => {
        atlas = loaded;
      })
      .catch((error) => {
        console.warn("atlas", error);
        failure = "The map couldn't load. Reload to try again.";
      });
  });

  $effect(() => {
    if (!session.ready) return;
    if (!session.admin) {
      goto(`${BASE_PATH}${stageHome()}`, { replaceState: true });
    } else if (answers === null) {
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
        });
    }
  });

  const dayFormat = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeZone: "UTC",
  });
</script>

<svelte:head>
  <title>Admin | Regionally</title>
</svelte:head>

<section class="flex flex-wrap items-center justify-between gap-3">
  <h1 class="text-xl font-extrabold tracking-tight sm:text-2xl">
    Admin
    {#if answers}
      <span class="font-semibold text-muted" data-testid="submission-count"
        >{answers.length}
        {answers.length === 1 ? "answer" : "answers"}</span
      >
    {/if}
  </h1>
  <Segmented
    label="Show"
    choices={[
      ["results", "Results"],
      ["answers", "All answers"],
    ]}
    bind:value={tab}
  />
</section>

{#if failure}
  <p class="text-sm text-danger" role="alert">{failure}</p>
{:else if !atlas || answers === null}
  <p class="text-muted">Loading the answers…</p>
{:else if tab === "results"}
  <ResultsView {atlas} {answers} admin />
{:else if answers.length === 0}
  <p class="text-muted">No answers yet.</p>
{:else}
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
{/if}
