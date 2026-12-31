<script lang="ts">
  import { tick } from "svelte";
  import { type Atlas, loadAtlas } from "#lib/atlas.ts";
  import { type Account, colorCountFor } from "#lib/backend.ts";
  import HelpButton from "#lib/components/help-button.svelte";
  import HelpPanel from "#lib/components/help-panel.svelte";
  import PointPainter from "#lib/components/point-painter.svelte";
  import RegionCount from "#lib/components/region-count.svelte";
  import TestButtons from "#lib/components/test-buttons.svelte";
  import { readPointsTestDraft, writePointsTestDraft } from "#lib/drafts.ts";
  import { type LandAtlas, loadLandAtlas } from "#lib/land-atlas.ts";
  import {
    decodePoints,
    emptyParts,
    encodePoints,
    type MapPoint,
    PART_NAMES,
  } from "#lib/points.ts";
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

  let atlas = $state.raw<Atlas | null>(null);
  let land = $state.raw<LandAtlas | null>(null);
  let points = $state.raw<MapPoint[]>([]);
  let failure = $state("");
  let painter: ReturnType<typeof PointPainter> | undefined = $state();
  // Set when Submit is pressed too early; cleared on the next change.
  let missingNote = $state("");
  // Whether the instructions are open over the map.
  let helpOpen = $state(false);
  // Whether what to start from is known: a draft, the test or nothing.
  let started = $state(false);

  $effect(() => {
    Promise.all([loadAtlas(), loadLandAtlas()])
      .then(([loadedAtlas, loadedLand]) => {
        atlas = loadedAtlas;
        land = loadedLand;
      })
      .catch((error) => {
        console.warn("land atlas", error);
        failure = "The map couldn't load. Reload to try again.";
      });
  });

  $effect(() => {
    colorCountFor(account.googleId).then((dealt) => {
      const draft = readPointsTestDraft(account.uid);
      colorCount = draft?.colorCount ?? test.start?.colorCount ?? dealt;
      points =
        draft?.points ?? decodePoints(test.start?.assignment ?? "") ?? [];
      started = true;
    });
  });

  const unusedColors = $derived.by(() => {
    const used = new Set(points.map((point) => point.color));
    return Array.from({ length: colorCount }, (_, color) => color).filter(
      (color) => !used.has(color),
    ).length;
  });
  const missingParts = $derived(emptyParts(points));
  const complete = $derived(unusedColors === 0 && missingParts.length === 0);

  /** "Alaska and Hawaii", "the lower 48, Alaska and Hawaii". */
  function listParts(names: string[]): string {
    return names.length <= 2
      ? names.join(" and ")
      : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  }

  /** Submit the test, or blink and say what's still missing. */
  async function pressSubmit(): Promise<void> {
    if (complete) {
      test.onsubmit({ colorCount, assignment: encodePoints(points) });
    } else {
      painter?.showMissing();
      const needs: string[] = [];
      if (unusedColors > 0) {
        needs.push(
          points.length === 0
            ? `Use all ${colorCount} colors`
            : unusedColors === 1
              ? "Use 1 more color"
              : `Use ${unusedColors} more colors`,
        );
      }
      if (missingParts.length > 0) {
        const where = `put a point in ${listParts(missingParts.map((part) => PART_NAMES[part]))}`;
        needs.push(
          needs.length === 0
            ? where.charAt(0).toUpperCase() + where.slice(1)
            : where,
        );
      }
      // Emptied first, so pressing again announces it again.
      missingNote = "";
      await tick();
      missingNote = `${needs.join(" and ")} to submit.`;
    }
  }

  function changed(): void {
    writePointsTestDraft(account.uid, colorCount, points);
    // It would go stale; the next press of Submit says it afresh.
    missingNote = "";
  }
</script>

{#if failure}
  <p class="text-sm text-danger" role="alert">{failure}</p>
{:else if atlas && land && started}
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

    <PointPainter
      bind:this={painter}
      bind:points
      {atlas}
      {land}
      bind:colorCount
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
    </PointPainter>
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
      Tap or click the land to put down a point of the chosen color. Between
      points of different colors the colors blend, across state lines too; land
      closed in by points of one color takes their color. Drag a point to move
      it, or press it to change its color or delete it. Zoom in to be precise,
      then drag from off the land or use Move to get around. Alaska and Hawaii
      each take their colors from their own points. Use every color. Colors are
      only labels: what counts is which places share one.
    </p>
  </HelpPanel>
{/snippet}

{#snippet submitButton()}
  <TestButtons onsubmit={pressSubmit} onback={test.onback} />
{/snippet}
