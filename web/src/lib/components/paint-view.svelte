<script lang="ts">
  import { tick } from "svelte";
  import { type Atlas, loadAtlas, shapesFor } from "#lib/atlas.ts";
  import { colorCountFor } from "#lib/backend.ts";
  import Button from "#lib/components/button.svelte";
  import Painter from "#lib/components/painter.svelte";
  import { deleteDraft, readDraft, writeDraft } from "#lib/drafts.ts";
  import { submitErrorMessage } from "#lib/firestore-backend.ts";
  import { encodeAssignment, STATES_MAP } from "#lib/maps.ts";
  import { UNPAINTED } from "#lib/palette.ts";
  import { backend, refreshStatus, session } from "#lib/session.svelte.ts";

  let {
    onready,
  }: {
    /** Called once its first content is drawn, or has failed to load. */
    onready?: () => void;
  } = $props();

  const map = STATES_MAP;

  let atlas = $state.raw<Atlas | null>(null);
  let colorCount = $state(0);
  let colors = $state<number[]>([]);
  let confirming = $state(false);
  let submitting = $state(false);
  let failure = $state("");
  let submitDialog: HTMLDialogElement | undefined = $state();
  let painter: ReturnType<typeof Painter> | undefined = $state();
  // Set when Submit is pressed with states unpainted; cleared once all are.
  let missingNote = $state("");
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
        onready?.();
      });
  });

  $effect(() => {
    if (session.account && loadingFor !== session.account.uid) {
      const { uid, googleId } = session.account;
      loadingFor = uid;
      colorCountFor(googleId).then((dealt) => {
        if (loadingFor !== uid) return;
        colorCount = dealt;
        colors =
          readDraft(uid, map, dealt) ?? map.pieceIds.map(() => UNPAINTED);
        loadedFor = uid;
      });
    }
  });

  $effect(() => {
    if (atlas && loadedFor) onready?.();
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
  const unusedColors = $derived(
    Array.from({ length: colorCount }, (_, color) => color).filter(
      (color) => !colors.includes(color),
    ).length,
  );
  const complete = $derived(
    colors.length > 0 && painted === colors.length && unusedColors === 0,
  );

  /** Open the confirmation, or blink and say what's still missing. */
  async function pressSubmit(): Promise<void> {
    if (complete) {
      confirming = true;
    } else if (atlas) {
      painter?.showMissing();
      const list = new Intl.ListFormat("en-US");
      const shapes = shapesFor(map, atlas);
      const missing = colors.flatMap((color, index) =>
        color === UNPAINTED ? [shapes[index].name] : [],
      );
      const steps = [
        ...(missing.length > 3
          ? [`paint ${missing.length} more states`]
          : missing.length > 0
            ? [`paint ${list.format(missing)}`]
            : []),
        ...(unusedColors === 1
          ? ["use 1 more color"]
          : unusedColors > 1
            ? [`use ${unusedColors} more colors`]
            : []),
      ];
      const sentence = steps.join(" and ");
      // Emptied first, so pressing again announces it again.
      missingNote = "";
      await tick();
      missingNote = `${sentence[0].toUpperCase()}${sentence.slice(1)} to submit.`;
    }
  }

  function changed(): void {
    if (loadedFor) writeDraft(loadedFor, map, colors);
    // Its counts would go stale; the next press of Submit says it afresh.
    missingNote = "";
  }

  async function submit(): Promise<void> {
    const account = session.account;
    if (!complete || !account) return;
    submitting = true;
    failure = "";
    try {
      await backend.submit(account, colorCount, encodeAssignment(colors));
      deleteDraft(account.uid, map);
      confirming = false;
      session.voted = true;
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

{#if !atlas && failure}
  <p class="text-sm text-danger" role="alert">{failure}</p>
{:else if atlas && loadedFor !== null}
  <div
    class="flex flex-col gap-3 sm:gap-4 phone:min-h-0 phone:flex-1"
    data-paint-app
  >
    <!-- On a phone the title takes the first line, and Submit sits beside the
       folded instructions; wider, Submit sits beside the title and text. On a
       phone on its side, the title gives its line to the map. -->
    <section
      class="grid shrink-0 grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1"
    >
      <h1
        class="col-span-2 text-xl font-extrabold tracking-tight sm:col-span-1 sm:text-2xl short:sr-only"
      >
        Paint the states into {colorCount} regions
      </h1>
      <p
        class="col-start-1 hidden max-w-2xl text-sm text-muted sm:block short:hidden"
      >
        Pick a color, then tap or drag over states. Paint every state, and use
        every color. Colors are only labels: what counts is which states share
        one, not which color they get. Regions don't have to touch. You can
        change anything until you submit. After that, it's final.
      </p>
      <details
        class="col-start-1 self-start text-sm text-muted sm:hidden short:block"
      >
        <summary class="cursor-pointer py-2 font-semibold text-accent">
          How to paint
        </summary>
        <p>
          Pick a color, then tap or drag over states. Pinch or use Move to get
          around. Paint every state, and use every color. Colors are only
          labels: what counts is which states share one, not which color they
          get. Regions don't have to touch. You can change anything until you
          submit. After that, it's final.
        </p>
      </details>
      <Button
        class="col-start-2 row-start-2 self-start max-sm:h-10 max-sm:px-4 sm:row-span-2 sm:row-start-1 sm:self-center"
        disabled={submitting}
        onclick={pressSubmit}
      >
        Submit
        <span class="font-normal tabular-nums opacity-80" data-testid="painted"
          >{painted}/{colors.length}</span
        >
      </Button>
    </section>

    {#if failure}
      <p class="text-sm text-danger" role="alert">{failure}</p>
    {/if}

    <Painter
      bind:this={painter}
      {map}
      {atlas}
      {colorCount}
      bind:colors
      onchange={changed}
      notice={missingNote}
    />
  </div>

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
