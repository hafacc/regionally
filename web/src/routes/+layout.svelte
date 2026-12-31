<script lang="ts">
  import "../app.css";
  import { BASE_PATH } from "#lib/base.ts";
  import EmulatorBadge from "#lib/components/emulator-badge.svelte";
  import { backend, session, startSession } from "#lib/session.svelte.ts";
  import {
    OG_IMAGE,
    SITE_DESCRIPTION,
    SITE_JSON_LD,
    SITE_NAME,
    SITE_TITLE,
    SITE_URL,
  } from "#lib/site.ts";

  let { children } = $props();

  $effect(() => {
    startSession();
  });

  async function signOut(): Promise<void> {
    session.adminOpen = false;
    await backend.signOut();
  }

  // The closing tag is split so it can't end this script block.
  const jsonLd = `<script type="application/ld+json">${JSON.stringify(SITE_JSON_LD)}</${"script"}>`;
</script>

<svelte:head>
  <title>{SITE_TITLE}</title>
  <meta name="description" content={SITE_DESCRIPTION}>
  <link rel="icon" href="{BASE_PATH}/icon.svg">
  <link rel="canonical" href="{SITE_URL}/">
  <meta property="og:type" content="website">
  <meta property="og:url" content="{SITE_URL}/">
  <meta property="og:site_name" content={SITE_NAME}>
  <meta property="og:title" content={SITE_TITLE}>
  <meta property="og:description" content={SITE_DESCRIPTION}>
  <meta property="og:image" content={OG_IMAGE.url}>
  <meta property="og:image:width" content={String(OG_IMAGE.width)}>
  <meta property="og:image:height" content={String(OG_IMAGE.height)}>
  <meta property="og:image:alt" content={OG_IMAGE.alt}>
  <meta property="og:locale" content="en_US">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content={SITE_TITLE}>
  <meta name="twitter:description" content={SITE_DESCRIPTION}>
  <meta name="twitter:image" content={OG_IMAGE.url}>
  {@html jsonLd}
</svelte:head>

<!-- While painting, the map takes the height the rest leaves of the screen;
     on a phone the page is exactly that tall, like an app, so nothing scrolls. -->
<div
  class="mx-auto flex min-h-dvh max-w-5xl flex-col px-4 pb-8 has-[[data-paint-app]]:pb-4 phone:has-[[data-paint-app]]:h-dvh phone:has-[[data-paint-app]]:pb-3"
>
  <header
    class="flex h-12 shrink-0 items-center justify-between gap-4 sm:h-16 short:h-10"
  >
    <a
      href="{BASE_PATH}/"
      onclick={() => (session.adminOpen = false)}
      class="text-lg font-extrabold tracking-tight text-text sm:text-xl"
    >
      Regionally
    </a>
    {#if session.account}
      <nav class="flex items-center gap-4 text-sm font-semibold">
        {#if session.admin}
          <button
            type="button"
            class="text-muted hover:text-text"
            onclick={() => (session.adminOpen = !session.adminOpen)}
          >
            {session.adminOpen ? "Close admin" : "Admin"}
          </button>
        {/if}
        <button
          type="button"
          class="text-muted hover:text-text"
          onclick={signOut}
        >
          Sign out
        </button>
      </nav>
    {/if}
  </header>
  <main class="flex min-h-0 flex-1 flex-col gap-3 sm:gap-4">
    {@render children()}
  </main>
</div>
<EmulatorBadge />
