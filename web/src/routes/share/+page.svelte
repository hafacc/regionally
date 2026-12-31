<script lang="ts">
  import { type Atlas, loadAtlas } from "#lib/atlas.ts";
  import { BASE_PATH } from "#lib/base.ts";
  import Card from "#lib/components/card.svelte";
  import CompareCard from "#lib/components/compare-card.svelte";
  import MapImage from "#lib/components/map-image.svelte";
  import OwnMapNote from "#lib/components/own-map-note.svelte";
  import { loadOwnAnswer } from "#lib/own-answer.ts";
  import { session } from "#lib/session.svelte.ts";
  import {
    compareMaps,
    mergedAgreement,
    type PaintedMap,
    readShareHash,
    regionCount,
  } from "#lib/share.ts";

  // Someone's shared map, carried in the address after `#`, which never
  // reaches a server. Showing it before the viewer answers is fine: it is one
  // person's view, not the consensus.
  let atlas = $state.raw<Atlas | null>(null);
  // undefined: not read yet; null: the link doesn't hold a map.
  let shared = $state.raw<PaintedMap | null | undefined>(undefined);

  $effect(() => {
    const read = () => {
      shared = readShareHash(location.hash);
    };
    read();
    addEventListener("hashchange", read);
    return () => removeEventListener("hashchange", read);
  });

  let failure = $state("");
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

  const answered = $derived(
    session.ready && session.account !== null && session.voted,
  );
  // The viewer's own map: undefined while it isn't known, null for none.
  let own = $state.raw<PaintedMap | null | "failed" | undefined>(undefined);
  const mine = $derived(own === "failed" || own === undefined ? null : own);
  $effect(() => {
    const account = session.account;
    own = undefined;
    if (!answered || !account) return;
    loadOwnAnswer(account).then((loaded) => {
      if (session.account?.uid === account.uid) own = loaded;
    });
  });
  // First drawn all at once, when it is known whether a second map goes
  // beside it; signing in later then adds that one without taking this down.
  const known = $derived(
    atlas !== null && session.ready && (!answered || own !== undefined),
  );
  let drawn = $state(false);
  $effect(() => {
    if (known) drawn = true;
  });

  const comparison = $derived(
    mine && shared
      ? compareMaps(
          mine.labels,
          shared.labels,
          Math.max(mine.groupCount, shared.groupCount),
        )
      : null,
  );

  const agreement = $derived(
    mine && shared ? mergedAgreement(mine.labels, shared.labels) : null,
  );

  const title = $derived.by(() => {
    if (shared) return `The US in ${regionCount(shared)} regions | Regionally`;
    else if (shared === null) return "This link is broken | Regionally";
    else return "Regionally";
  });

  // The state pointed at, on every map shown.
  let named = $state<number | null>(null);
</script>

<svelte:head>
  <title>{title}</title>
  <meta name="robots" content="noindex">
</svelte:head>

{#if shared === null}
  <section class="flex flex-col items-start gap-3 pt-2 sm:pt-8">
    <h1 class="text-xl font-extrabold tracking-tight sm:text-2xl">
      This link is broken
    </h1>
    <p class="max-w-md text-muted">
      It should end in the map it shares, and that part is missing or cut short.
      Ask for the link again, or paint your own.
    </p>
    {@render siteLink()}
  </section>
{:else if failure}
  <p class="text-sm text-danger" role="alert">{failure}</p>
{:else if shared && atlas && (known || drawn)}
  <section class="flex flex-col gap-1">
    <h1 class="text-xl font-extrabold tracking-tight sm:text-2xl">
      The US in {regionCount(shared)} regions
    </h1>
    <p class="max-w-2xl text-sm text-muted" data-testid="shared-intro">
      {#if regionCount(shared) === shared.groupCount}
        The person who shared this had to divide the map into
        {shared.groupCount} regions.
      {:else}
        The person who shared this had {shared.groupCount} colors to divide the
        map with, and used {regionCount(shared)}.
      {/if}
      These are the regions they picked.
    </p>
  </section>
  {#if mine && comparison && agreement}
    <CompareCard
      title="Your regions next to theirs"
      mineCaption="Your {regionCount(mine)} regions"
      otherCaption="Their {regionCount(shared)} regions, in your colors"
      mine={mineMap}
      other={sharedMap}
    >
      <p data-testid="shared-agreement">
        {#if agreement.mineRegions !== agreement.otherRegions}
          Merge
          {agreement.otherRegions > agreement.mineRegions ? "their" : "your"}
          {Math.max(agreement.mineRegions, agreement.otherRegions)} regions into
          {Math.min(agreement.mineRegions, agreement.otherRegions)}, and you
          agree on
          <strong>{agreement.agree} of {shared.labels.length}</strong> states.
        {:else if agreement.agree === shared.labels.length}
          These are the same regions as yours.
        {:else}
          You and the person who shared this agree on
          <strong>{agreement.agree} of {shared.labels.length}</strong> states.
        {/if}
      </p>
    </CompareCard>
  {:else}
    <Card class="flex flex-col">
      <div
        class="w-full max-w-[calc((100dvh-18.25rem)*1.7)] min-w-72 self-center short:max-w-[max(60%,calc((100dvh-3rem)*1.7))]"
      >
        <MapImage
          picture={{ kind: "states", atlas, labels: shared.labels }}
          label="A map of the US divided into {regionCount(shared)} regions"
          bind:named
        />
      </div>
    </Card>
  {/if}
  <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
    {@render siteLink()}
    {#if answered && (own === null || own === "failed")}
      <OwnMapNote failed={own === "failed"} class="max-w-2xl min-w-72 flex-1" />
    {:else if !answered}
      <p class="min-w-72 flex-1 text-sm text-muted">
        Divide the map yourself, and you'll see the consensus maps: the regions
        everyone's answers agree on most. You can explore them for different
        numbers of regions and see how yours compares.
      </p>
    {/if}
  </div>
{/if}

{#snippet siteLink()}
  <a
    class="inline-flex h-11 items-center justify-center rounded-full bg-accent px-5 text-[0.9375rem] font-semibold text-on-accent hover:opacity-90"
    href="{BASE_PATH}/"
  >
    {answered ? "See your results" : "Paint your own"}
  </a>
{/snippet}

{#snippet mineMap()}
  {#if atlas && mine}
    <MapImage
      picture={{ kind: "states", atlas, labels: mine.labels }}
      label="A map of your {regionCount(mine)} regions"
      bind:named
      group="compare"
    />
  {/if}
{/snippet}

{#snippet sharedMap()}
  {#if atlas && shared && comparison}
    <MapImage
      picture={{ kind: "states", atlas, labels: comparison.recolored }}
      label="A map of their {regionCount(shared)} regions, in your colors"
      bind:named
      group="compare"
    />
  {/if}
{/snippet}
