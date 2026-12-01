<script lang="ts">
  import { type Atlas, loadAtlas } from "#lib/atlas.ts";
  import { BASE_PATH } from "#lib/base.ts";
  import Button from "#lib/components/button.svelte";
  import Painter from "#lib/components/painter.svelte";
  import {
    dealtColors,
    deleteDraft,
    readDraft,
    writeDraft,
  } from "#lib/drafts.ts";
  import { submitErrorMessage } from "#lib/firestore-backend.ts";
  import { encodeAssignment, STATES_MAP } from "#lib/maps.ts";
  import { UNPAINTED } from "#lib/palette.ts";
  import {
    backend,
    refreshStatus,
    session,
    stageHome,
  } from "#lib/session.svelte.ts";
  import { goto } from "$app/navigation";

  const map = STATES_MAP;

  let atlas = $state.raw<Atlas | null>(null);
  let colorCount = $state(0);
  let colors = $state<number[]>([]);
  let confirming = $state(false);
  let submitting = $state(false);
  let failure = $state("");
  let submitDialog: HTMLDialogElement | undefined = $state();
  // The uid whose draft is loaded, so a new sign-in loads its own.
  let loadedFor = $state<string | null>(null);
  // The uid whose number of colors is being worked out, so it's asked once.
  let loadingFor: string | null = null;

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

  // Only signed-in people who haven't voted paint.
  $effect(() => {
    if (!session.ready) return;
    if (stageHome() !== "/paint/") {
      goto(`${BASE_PATH}${stageHome()}`, { replaceState: true });
    } else if (session.account && loadingFor !== session.account.uid) {
      const { uid, googleId } = session.account;
      loadingFor = uid;
      dealtColors(googleId).then((dealt) => {
        if (loadingFor !== uid) return;
        colorCount = dealt;
        colors =
          readDraft(uid, map, dealt) ?? map.pieceIds.map(() => UNPAINTED);
        loadedFor = uid;
      });
    }
  });

  // The submit confirmation is a modal dialog, open while `confirming` says so.
  $effect(() => {
    if (!submitDialog) return;
    if (confirming) {
      if (!submitDialog.open) submitDialog.showModal();
    } else if (submitDialog.open) {
      submitDialog.close();
    }
  });

  const painted = $derived(
    colors.filter((color) => color !== UNPAINTED).length,
  );
  const complete = $derived(colors.length > 0 && painted === colors.length);
  const unusedColors = $derived(
    Array.from({ length: colorCount }, (_, color) => color).filter(
      (color) => !colors.includes(color),
    ).length,
  );

  function changed(): void {
    if (loadedFor) writeDraft(loadedFor, map, colors);
  }

  async function submit(): Promise<void> {
    const account = session.account;
    if (!complete || !account) return;
    submitting = true;
    failure = "";
    try {
      await backend.submit(account, colorCount, encodeAssignment(colors));
      deleteDraft(account.uid, map);
      session.voted = true;
      confirming = false;
      await goto(`${BASE_PATH}/results/`);
    } catch (error) {
      console.warn("submit", error);
      confirming = false;
      await refreshStatus();
      failure = session.voted
        ? "This account has already submitted an answer."
        : submitErrorMessage(error);
    } finally {
      submitting = false;
    }
  }
</script>

<svelte:head>
  <title>Paint the states | Regionally</title>
</svelte:head>

{#if !atlas || loadedFor === null}
  <p class="text-muted">Loading the map…</p>
{:else}
  <!-- On a phone the title takes the first line, and Submit sits beside the
       folded instructions; wider, Submit sits beside the title and text. -->
  <section class="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1">
    <h1
      class="col-span-2 text-xl font-extrabold tracking-tight sm:col-span-1 sm:text-2xl"
    >
      Paint the states into {colorCount} regions
    </h1>
    <p class="col-start-1 hidden max-w-2xl text-sm text-muted sm:block">
      Pick a color, then tap or drag over states. Paint every state. Regions
      don't have to touch, and you don't have to use every color. You can submit
      once.
    </p>
    <details class="col-start-1 self-start text-sm text-muted sm:hidden">
      <summary class="cursor-pointer py-2 font-semibold text-accent">
        How to paint
      </summary>
      <p>
        Pick a color, then tap or drag over states. Pinch or use Move to get
        around. Paint every state. Regions don't have to touch, and you don't
        have to use every color. You can submit once.
      </p>
    </details>
    <Button
      class="col-start-2 row-start-2 self-start max-sm:h-10 max-sm:px-4 sm:row-span-2 sm:row-start-1 sm:self-center"
      disabled={!complete || submitting}
      onclick={() => (confirming = true)}
    >
      Submit
    </Button>
  </section>

  {#if failure}
    <p class="text-sm text-danger" role="alert">{failure}</p>
  {/if}

  <Painter {map} {atlas} {colorCount} bind:colors onchange={changed} />

  <!-- Escape and Keep painting both close it without submitting. -->
  <dialog
    bind:this={submitDialog}
    class="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-2xl bg-surface p-0 text-text backdrop:bg-black/50"
    aria-labelledby="submit-title"
    aria-describedby="submit-text"
    onclose={() => (confirming = false)}
  >
    <div class="flex flex-col gap-2 p-5 sm:p-6">
      <h2 id="submit-title" class="text-lg font-bold">Submit for good?</h2>
      <p id="submit-text" class="text-sm text-muted">
        You get one answer, and you can't change it later.
        {#if unusedColors > 0}
          {unusedColors === 1
            ? "You didn't use one color."
            : `You didn't use ${unusedColors} colors.`}
          That's fine.
        {/if}
      </p>
      <div class="mt-3 flex flex-wrap justify-end gap-1">
        <Button
          variant="ghost"
          class="px-4"
          onclick={() => (confirming = false)}
        >
          Keep painting
        </Button>
        <Button class="px-4" onclick={submit} disabled={submitting}>
          {submitting ? "Submitting…" : "Submit for good"}
        </Button>
      </div>
    </div>
  </dialog>
{/if}
