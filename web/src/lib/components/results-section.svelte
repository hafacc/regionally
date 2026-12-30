<script lang="ts">
  import { type Atlas, loadAtlas } from "#lib/atlas.ts";
  import type { Account, StoredAnswer } from "#lib/backend.ts";
  import ConsensusCompare from "#lib/components/consensus-compare.svelte";
  import OwnMapNote from "#lib/components/own-map-note.svelte";
  import ResultsView from "#lib/components/results-view.svelte";
  import { readOwnAnswer } from "#lib/drafts.ts";
  import { STATES_MAP } from "#lib/maps.ts";
  import { backend, session } from "#lib/session.svelte.ts";

  let {
    account,
    onready,
  }: {
    /** Whose results these are. */
    account: Account;
    /** Called once its first content is drawn, or has failed to load. */
    onready?: () => void;
  } = $props();

  let atlas = $state.raw<Atlas | null>(null);
  let answers = $state.raw<StoredAnswer[] | null>(null);
  let failure = $state("");
  const mine = $derived(readOwnAnswer(account.uid, STATES_MAP));

  $effect(() => {
    loadAtlas()
      .then((loaded) => {
        atlas = loaded;
      })
      .catch((error) => {
        console.warn("atlas", error);
        failure = "The map couldn't load. Reload to try again.";
        onready?.();
      });
    backend
      .answers()
      .then((loaded) => {
        answers = loaded;
      })
      .catch((error) => {
        console.warn("answers", error);
        failure = "The answers couldn't load. Reload to try again.";
        onready?.();
      });
  });
</script>

<section class="flex flex-col gap-1">
  <h1 class="text-xl font-extrabold tracking-tight sm:text-2xl">
    The consensus regions
  </h1>
  <p class="max-w-2xl text-sm text-muted">
    Thanks for answering. Pick a number of regions to see the split closest to
    everyone's answers.
  </p>
</section>

{#if session.refused}
  <p class="text-sm text-danger" role="alert">
    This account has already submitted an answer, so this one wasn't saved.
  </p>
{/if}
{#if failure}
  <p class="text-sm text-danger" role="alert">{failure}</p>
{:else if atlas && answers !== null}
  {#if mine}
    <ConsensusCompare drawing={{ kind: "states", atlas }} {answers} {mine} />
  {:else}
    <OwnMapNote class="max-w-2xl" />
  {/if}
  <ResultsView drawing={{ kind: "states", atlas }} {answers} {mine} {onready} />
{/if}
