<script lang="ts">
  import "../app.css";
  import { BASE_PATH } from "#lib/base.ts";
  import EmulatorBadge from "#lib/components/emulator-badge.svelte";
  import { backend, session, startSession } from "#lib/session.svelte.ts";
  import { goto } from "$app/navigation";

  let { children } = $props();

  $effect(() => {
    startSession();
  });

  async function signOut(): Promise<void> {
    await backend.signOut();
    await goto(`${BASE_PATH}/`);
  }
</script>

<svelte:head>
  <title>Regionally</title>
  <meta
    name="description"
    content="Paint the US into regions, then see the consensus regions."
  >
  <link rel="icon" href="{BASE_PATH}/icon.svg">
</svelte:head>

<div class="mx-auto flex min-h-dvh max-w-5xl flex-col px-4 pb-8">
  <header class="flex h-12 items-center justify-between gap-4 sm:h-16">
    <a
      href="{BASE_PATH}/"
      class="text-lg font-extrabold tracking-tight text-text sm:text-xl"
    >
      Regionally
    </a>
    {#if session.account}
      <nav class="flex items-center gap-4 text-sm font-semibold">
        {#if session.admin}
          <a class="text-muted hover:text-text" href="{BASE_PATH}/admin/">
            Admin
          </a>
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
  <main class="flex flex-1 flex-col gap-3 sm:gap-4">{@render children()}</main>
</div>
<EmulatorBadge />
