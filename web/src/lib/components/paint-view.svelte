<script lang="ts">
  import { tick } from "svelte";
  import { type Atlas, loadAtlas, shapesFor } from "#lib/atlas.ts";
  import { type Account, colorCountFor } from "#lib/backend.ts";
  import Button from "#lib/components/button.svelte";
  import HelpButton from "#lib/components/help-button.svelte";
  import HelpPanel from "#lib/components/help-panel.svelte";
  import Painter from "#lib/components/painter.svelte";
  import RegionCount from "#lib/components/region-count.svelte";
  import TestButtons from "#lib/components/test-buttons.svelte";
  import {
    deleteDraft,
    readDraft,
    readTestDraft,
    voteDraftKey,
    writeDraft,
    writeOwnAnswer,
    writeTestDraft,
  } from "#lib/drafts.ts";
  import { submitErrorMessage } from "#lib/firestore-backend.ts";
  import { decodeAssignment, encodeAssignment, STATES_MAP } from "#lib/maps.ts";
  import { UNPAINTED } from "#lib/palette.ts";
  import { phoneOnSide } from "#lib/screen.ts";
  import { backend, session } from "#lib/session.svelte.ts";
  import type { TestPainting } from "#lib/state-answers.ts";
  import { STATES_VARIANT } from "#lib/variants.ts";
  import { submitAnswer } from "#lib/vote.ts";

  let {
    account,
    test,
    colorCount = $bindable(0),
    onready,
  }: {
    /** Who is painting. */
    account: Account;
    /** Where the test starts and goes, when an admin paints one in place of a vote. */
    test?: TestPainting;
    /** How many colors there are to paint with, 0 until that is known. */
    colorCount?: number;
    /** Called once its first content is drawn, or has failed to load. */
    onready?: () => void;
  } = $props();

  const map = STATES_MAP;
  const FINAL =
    "You can change anything until you submit. After that, it's final.";

  let atlas = $state.raw<Atlas | null>(null);
  let colors = $state<number[]>([]);
  let confirming = $state(false);
  let submitting = $state(false);
  let failure = $state("");
  let submitDialog: HTMLDialogElement | undefined = $state();
  let painter: ReturnType<typeof Painter> | undefined = $state();
  // Set when Submit is pressed with states unpainted; cleared once all are.
  let missingNote = $state("");
  // Whether the instructions are open over the map.
  let helpOpen = $state(false);
  // Whether what to start from is known: a draft, the test or nothing.
  let started = $state(false);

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
    colorCountFor(account.googleId).then((dealt) => {
      const draft = test && readTestDraft(account.uid, map);
      colorCount = draft?.colorCount ?? test?.start?.colorCount ?? dealt;
      colors =
        (test
          ? draft?.colors
          : readDraft(voteDraftKey(account.uid), map, dealt)) ??
        (test?.start
          ? Array.from(decodeAssignment(test.start.assignment))
          : map.pieceIds.map(() => UNPAINTED));
      started = true;
    });
  });

  $effect(() => {
    if (atlas && started) onready?.();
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

  /** Open the confirmation or submit the test, or blink and say what's still missing. */
  async function pressSubmit(): Promise<void> {
    if (complete && test) {
      test.onsubmit({ colorCount, assignment: encodeAssignment(colors) });
    } else if (complete) {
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
    if (test) writeTestDraft(account.uid, map, colorCount, colors);
    else writeDraft(voteDraftKey(account.uid), colors);
    // Its counts would go stale; the next press of Submit says it afresh.
    missingNote = "";
  }

  async function submit(): Promise<void> {
    if (!complete) return;
    submitting = true;
    failure = "";
    try {
      const outcome = await submitAnswer(
        backend,
        account,
        colorCount,
        encodeAssignment(colors),
      );
      if (outcome === "saved") {
        writeOwnAnswer(account.uid, map, {
          groupCount: colorCount,
          labels: Int8Array.from(colors),
        });
        deleteDraft(voteDraftKey(account.uid));
      }
      session.refused = outcome === "refused";
      session.voted = true;
    } catch (error) {
      failure = submitErrorMessage(error);
    } finally {
      confirming = false;
      submitting = false;
    }
  }
</script>

{#if !atlas && failure}
  <p class="text-sm text-danger" role="alert">{failure}</p>
{:else if atlas && started}
  <div
    class="flex flex-1 flex-col gap-3 sm:gap-4 phone:min-h-0 short:gap-0"
    data-paint-app
  >
    {#if !test}
      <!-- On a phone the title takes the first line, and Submit sits beside the
         button for the instructions; wider, Submit sits beside the title and text. On a
         phone on its side, the title gives its line to the map, and Submit and
         the instructions go to the rail beside it. -->
      <section
        class="grid shrink-0 grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1"
      >
        <h1
          class="col-span-2 text-xl font-extrabold tracking-tight sm:col-span-1 sm:text-2xl short:sr-only"
        >
          {STATES_VARIANT.paintTitle(colorCount)}
        </h1>
        <p
          class="col-start-1 hidden max-w-2xl text-sm text-muted sm:block short:hidden"
        >
          Pick a color, then tap or drag over states. Paint every state, and use
          every color. Colors are only labels: what counts is which states share
          one, not which color they get. Regions don't have to touch.
          {FINAL}
        </p>
        {#if !phoneOnSide.current}
          {@render howTo()}
          {@render submitButton()}
        {/if}
      </section>
    {:else if !phoneOnSide.current}
      <!-- The admin page has the title. On an upright phone the number of
         regions gets a line of its own; on its side, all of this goes to the
         rails beside the map. -->
      <div
        class="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 upright:gap-y-2.5"
      >
        {@render regions()}
        {@render howTo()}
        {@render submitButton()}
      </div>
    {/if}

    {#if failure}
      <p class="text-sm text-danger short:mb-2" role="alert">{failure}</p>
    {/if}

    <Painter
      bind:this={painter}
      {map}
      {atlas}
      bind:colorCount
      bind:colors
      onchange={changed}
      notice={missingNote}
      regions={test && regions}
    >
      {#snippet actions()}
        {@render submitButton()}
      {/snippet}
      {#snippet help()}
        {@render howTo()}
      {/snippet}
      {#snippet helpText()}
        {@render howToText()}
      {/snippet}
    </Painter>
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

{#snippet regions()}
  <RegionCount {colorCount} onpick={(count) => painter?.changeCount(count)} />
{/snippet}

{#snippet howTo()}
  <HelpButton
    bind:open={helpOpen}
    title="How to paint"
    always={test !== undefined}
  />
{/snippet}

{#snippet howToText()}
  <HelpPanel bind:open={helpOpen} title="How to paint">
    <p>
      Pick a color, then tap or drag over states. Zoom in to reach small ones,
      then drag from off the states or use Move to get around. Paint every
      state, and use every color. Colors are only labels: what counts is which
      states share one, not which color they get. Regions don't have to touch.
      {#if !test}
        {FINAL}
      {/if}
    </p>
  </HelpPanel>
{/snippet}

{#snippet submitButton()}
  {#if test}
    <TestButtons onsubmit={pressSubmit} onback={test.onback} />
  {:else}
    <Button
      class="col-start-2 row-start-2 self-start max-sm:h-10 max-sm:px-4 sm:row-span-2 sm:row-start-1 sm:self-center short:h-10 short:w-full short:shrink-0 short:px-3"
      disabled={submitting}
      onclick={pressSubmit}
    >
      Submit
      <span class="font-normal tabular-nums opacity-80" data-testid="painted"
        >{painted}/{colors.length}</span
      >
    </Button>
  {/if}
{/snippet}
