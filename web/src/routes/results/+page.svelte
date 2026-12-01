<script lang="ts">
  import { type Atlas, loadAtlas } from "#lib/atlas.ts";
  import type { StoredAnswer } from "#lib/backend.ts";
  import { BASE_PATH } from "#lib/base.ts";
  import ResultsView from "#lib/components/results-view.svelte";
  import { backend, session, stageHome } from "#lib/session.svelte.ts";
  import { goto } from "$app/navigation";

  let atlas = $state.raw<Atlas | null>(null);
  let answers = $state.raw<StoredAnswer[] | null>(null);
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

  // Results are for people who have voted.
  $effect(() => {
    if (!session.ready) return;
    if (stageHome() !== "/results/") {
      goto(`${BASE_PATH}${stageHome()}`, { replaceState: true });
    } else if (answers === null) {
      backend
        .answers()
        .then((loaded) => {
          answers = loaded;
        })
        .catch((error) => {
          console.warn("answers", error);
          failure = "The answers couldn't load. Reload to try again.";
        });
    }
  });
</script>

<svelte:head>
  <title>Results | Regionally</title>
</svelte:head>

<section class="flex flex-col gap-1">
  <h1 class="text-xl font-extrabold tracking-tight sm:text-2xl">
    The consensus regions
  </h1>
  <p class="max-w-2xl text-sm text-muted">
    Thanks for answering. Pick a number of regions to see the split closest to
    everyone's answers.
  </p>
</section>

{#if failure}
  <p class="text-sm text-danger" role="alert">{failure}</p>
{:else if !atlas || answers === null}
  <p class="text-muted">Loading the answers…</p>
{:else}
  <ResultsView {atlas} {answers} />
{/if}
