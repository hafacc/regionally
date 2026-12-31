<script lang="ts">
  import { fade } from "svelte/transition";
  import { BASE_PATH } from "#lib/base.ts";
  import AccountFailure from "#lib/components/account-failure.svelte";
  import AdminView from "#lib/components/admin-view.svelte";
  import Landing from "#lib/components/landing.svelte";
  import PaintView from "#lib/components/paint-view.svelte";
  import ResultsSection from "#lib/components/results-section.svelte";
  import { session } from "#lib/session.svelte.ts";
  import { SITE_TITLE, SITE_URL } from "#lib/site.ts";
  import { browser } from "$app/env";

  // The one page: sign-in, then painting, then the results, with the admin
  // page in their place while an admin has it open. The static build holds
  // the signed-out landing, so it reads without JavaScript; with it, the
  // splash covers the page until the real view has drawn.
  const view = $derived(
    !browser
      ? "landing"
      : !session.ready
        ? "loading"
        : !session.account
          ? "landing"
          : session.admin && session.adminOpen
            ? "admin"
            : session.failure
              ? "failed"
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
    landing: SITE_TITLE,
    loading: SITE_TITLE,
    failed: SITE_TITLE,
    admin: "Admin | Regionally",
    results: "Results | Regionally",
    paint: "Paint the states | Regionally",
  };
</script>

<svelte:head>
  <title>{TITLES[view]}</title>
  <link rel="canonical" href="{SITE_URL}/">
  <meta property="og:url" content="{SITE_URL}/">
</svelte:head>

{#if !loaded}
  <div
    class="fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-bg"
    role="status"
    aria-label="Loading"
    id="splash"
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
{:else if view === "admin" && session.account}
  {#key session.account.uid}
    <AdminView account={session.account} {onready} />
  {/key}
{:else if view === "failed"}
  <AccountFailure {onready} />
{:else if session.account}
  {#key session.account.uid}
    {#if view === "results"}
      <ResultsSection account={session.account} {onready} />
    {:else}
      <PaintView account={session.account} {onready} />
    {/if}
  {/key}
{/if}
