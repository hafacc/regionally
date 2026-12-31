<script lang="ts">
  import { tick } from "svelte";
  import { type Account, colorCountFor } from "#lib/backend.ts";
  import CountyPainter from "#lib/components/county-painter.svelte";
  import HelpButton from "#lib/components/help-button.svelte";
  import HelpPanel from "#lib/components/help-panel.svelte";
  import RegionCount from "#lib/components/region-count.svelte";
  import TestButtons from "#lib/components/test-buttons.svelte";
  import { type CountyAtlas, loadCountyAtlas } from "#lib/county-atlas.ts";
  import { readTestDraft, writeTestDraft } from "#lib/drafts.ts";
  import {
    COUNTIES_MAP,
    decodeAssignment,
    encodeAssignment,
  } from "#lib/maps.ts";
  import { UNPAINTED } from "#lib/palette.ts";
  import { phoneOnSide } from "#lib/screen.ts";
  import type { TestPainting } from "#lib/state-answers.ts";

  let {
    account,
    test,
    colorCount = $bindable(0),
  }: {
    /** The admin painting it. */
    account: Account;
    /** Where the test starts and goes. */
    test: TestPainting;
    /** How many colors there are to paint with, 0 until that is known. */
    colorCount?: number;
  } = $props();

  const map = COUNTIES_MAP;

  let atlas = $state.raw<CountyAtlas | null>(null);
  // Painted in place by the painter; `revision` marks each change.
  let colors = $state.raw(new Int8Array(0));
  let revision = $state(0);
  let failure = $state("");
  let painter: ReturnType<typeof CountyPainter> | undefined = $state();
  // Set when Submit is pressed too early; cleared on the next change.
  let missingNote = $state("");
  // Whether the instructions are open over the map.
  let helpOpen = $state(false);
  // Whether what to start from is known: a draft, the test or nothing.
  let started = $state(false);

  $effect(() => {
    loadCountyAtlas()
      .then((loaded) => {
        atlas = loaded;
      })
      .catch((error) => {
        console.warn("county atlas", error);
        failure = "The map couldn't load. Reload to try again.";
      });
  });

  $effect(() => {
    colorCountFor(account.googleId).then((dealt) => {
      const draft = readTestDraft(account.uid, map);
      colorCount = draft?.colorCount ?? test.start?.colorCount ?? dealt;
      colors = draft
        ? Int8Array.from(draft.colors)
        : test.start
          ? Int8Array.from(decodeAssignment(test.start.assignment))
          : new Int8Array(map.pieceIds.length).fill(UNPAINTED);
      started = true;
    });
  });

  const unusedColors = $derived.by(() => {
    void revision;
    const used = new Set(colors);
    return Array.from({ length: colorCount }, (_, color) => color).filter(
      (color) => !used.has(color),
    ).length;
  });
  const unpainted = $derived.by(() => {
    void revision;
    return colors.reduce(
      (count, color) => count + (color === UNPAINTED ? 1 : 0),
      0,
    );
  });
  const complete = $derived(unpainted === 0 && unusedColors === 0);

  /** Submit the test, or blink and say what's still missing. */
  async function pressSubmit(): Promise<void> {
    if (complete) {
      test.onsubmit({ colorCount, assignment: encodeAssignment(colors) });
    } else {
      painter?.showMissing();
      const steps =
        unpainted === colors.length
          ? [`paint with all ${colorCount} colors`]
          : [
              ...(unpainted === 1
                ? ["paint 1 more county"]
                : unpainted > 1
                  ? [`paint ${unpainted.toLocaleString("en-US")} more counties`]
                  : []),
              ...(unusedColors === 1
                ? ["use 1 more color"]
                : unusedColors > 1
                  ? [`use ${unusedColors} more colors`]
                  : []),
            ];
      const sentence = steps.join(" and ");
      // Fill the rest only helps once something is painted.
      const hint =
        unpainted > 0 && unpainted < colors.length
          ? " Fill the rest paints the counties left with the nearest color."
          : "";
      // Emptied first, so pressing again announces it again.
      missingNote = "";
      await tick();
      missingNote = `${sentence[0].toUpperCase()}${sentence.slice(1)} to submit.${hint}`;
    }
  }

  function changed(): void {
    revision++;
    writeTestDraft(account.uid, map, colorCount, Array.from(colors));
    // It would go stale; the next press of Submit says it afresh.
    missingNote = "";
  }
</script>

{#if !atlas && failure}
  <p class="text-sm text-danger" role="alert">{failure}</p>
{:else if atlas && started}
  <div
    class="flex flex-1 flex-col gap-3 sm:gap-4 phone:min-h-0 short:gap-0"
    data-paint-app
  >
    {#if !phoneOnSide.current}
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

    <CountyPainter
      bind:this={painter}
      {atlas}
      bind:colorCount
      {colors}
      onchange={changed}
      notice={missingNote}
      {regions}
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
    </CountyPainter>
  </div>
{/if}

{#snippet regions()}
  <RegionCount {colorCount} onpick={(count) => painter?.changeCount(count)} />
{/snippet}

{#snippet howTo()}
  <HelpButton bind:open={helpOpen} title="How to paint" always />
{/snippet}

{#snippet howToText()}
  <HelpPanel bind:open={helpOpen} title="How to paint">
    <p>
      Pick a color and brush over the map; borders don't need to be exact. Zoom
      in to be precise, then drag from where the brush is clear of the land, or
      use Move, to get around. Paint every county and use every color: Fill the
      rest gives the counties left the color painted nearest to them. Colors are
      only labels: what counts is which counties share one.
    </p>
  </HelpPanel>
{/snippet}

{#snippet submitButton()}
  <TestButtons onsubmit={pressSubmit} onback={test.onback} />
{/snippet}
