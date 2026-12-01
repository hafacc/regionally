<script lang="ts">
  import AdminView from "#lib/components/admin-view.svelte";
  import Landing from "#lib/components/landing.svelte";
  import PaintView from "#lib/components/paint-view.svelte";
  import ResultsSection from "#lib/components/results-section.svelte";
  import { session } from "#lib/session.svelte.ts";

  // The one page: sign-in, then painting, then the results, with the admin
  // view in their place while an admin has it open.
  const view = $derived(
    !session.account
      ? "landing"
      : !session.ready
        ? "loading"
        : session.admin && session.adminOpen
          ? "admin"
          : session.voted
            ? "results"
            : "paint",
  );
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

{#if view === "landing"}
  <Landing />
{:else if view === "loading"}
  <p class="text-muted">Loading…</p>
{:else if view === "admin"}
  <AdminView />
{:else if view === "results"}
  <ResultsSection />
{:else}
  {#key session.account?.uid}
    <PaintView />
  {/key}
{/if}
