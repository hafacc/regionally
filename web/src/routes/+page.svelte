<script lang="ts">
  import { fade } from "svelte/transition";
  import { BASE_PATH } from "#lib/base.ts";
  import AdminView from "#lib/components/admin-view.svelte";
  import Landing from "#lib/components/landing.svelte";
  import PaintView from "#lib/components/paint-view.svelte";
  import ResultsSection from "#lib/components/results-section.svelte";
  import { session } from "#lib/session.svelte.ts";

  // The one page: sign-in, then painting, then the results, with the admin
  // view in their place while an admin has it open.
  const view = $derived(
    !session.ready
      ? "loading"
      : !session.account
        ? "landing"
        : session.admin && session.adminOpen
          ? "admin"
          : session.voted
            ? "results"
            : "paint",
  );

  // The splash covers a full page load, until the first view has drawn its
  // content, so the page doesn't fill in piece by piece. Later views come
  // up blank until they're drawn.
  let loaded = $state(false);
  function onready(): void {
    loaded = true;
  }

  const TITLES = {
    landing: "Regionally",
    loading: "Regionally",
    admin: "Admin | Regionally",
    results: "Results | Regionally",
    paint: "Paint the states | Regionally",
  };
</script>

<svelte:head>
  <title>{TITLES[view]}</title>
</svelte:head>

{#if !loaded}
  <div
    class="fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-bg"
    role="status"
    aria-label="Loading"
    data-testid="splash"
    out:fade={{ duration: 200 }}
  >
    <img
      src="{BASE_PATH}/icon.svg"
      alt=""
      class="h-16 w-16 animate-pulse motion-reduce:animate-none"
    >
    <p class="text-2xl font-extrabold tracking-tight text-text">Regionally</p>
  </div>
{/if}

{#if view === "landing"}
  <Landing {onready} />
{:else if view === "loading"}
  <!-- Blank until drawn: the splash covers it on a full page load. -->
{:else if view === "admin"}
  <AdminView {onready} />
{:else if view === "results"}
  <ResultsSection {onready} />
{:else}
  {#key session.account?.uid}
    <PaintView {onready} />
  {/key}
{/if}
