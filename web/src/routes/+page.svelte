<script lang="ts">
  import { type Atlas, loadAtlas } from "#lib/atlas.ts";
  import { BASE_PATH } from "#lib/base.ts";
  import Button from "#lib/components/button.svelte";
  import GroupMap from "#lib/components/group-map.svelte";
  import { signInErrorMessage } from "#lib/firestore-backend.ts";
  import { STATE_BY_FIPS, STATES_MAP } from "#lib/maps.ts";
  import { backend, session, stageHome } from "#lib/session.svelte.ts";
  import { goto } from "$app/navigation";

  // The Census Bureau's four regions, as an example of a painted map.
  const CENSUS_REGIONS: Record<string, number> = {
    ...Object.fromEntries(
      ["ct", "me", "ma", "nh", "ri", "vt", "nj", "ny", "pa"].map((postal) => [
        postal,
        1,
      ]),
    ),
    ...Object.fromEntries(
      [
        "il",
        "in",
        "mi",
        "oh",
        "wi",
        "ia",
        "ks",
        "mn",
        "mo",
        "ne",
        "nd",
        "sd",
      ].map((postal) => [postal, 2]),
    ),
    ...Object.fromEntries(
      [
        "az",
        "co",
        "id",
        "mt",
        "nv",
        "nm",
        "ut",
        "wy",
        "ak",
        "ca",
        "hi",
        "or",
        "wa",
      ].map((postal) => [postal, 0]),
    ),
  };
  const example = STATES_MAP.pieceIds.map(
    (fips) => CENSUS_REGIONS[STATE_BY_FIPS.get(fips)?.postal ?? ""] ?? 4,
  );

  let atlas = $state.raw<Atlas | null>(null);
  let busy = $state(false);
  let failure = $state("");

  $effect(() => {
    loadAtlas()
      .then((loaded) => {
        atlas = loaded;
      })
      .catch((error) => console.warn("atlas", error));
  });

  // Signed-in people belong on the paint page or, once they've voted, the
  // results.
  $effect(() => {
    if (session.ready && session.account) {
      goto(`${BASE_PATH}${stageHome()}`, { replaceState: true });
    }
  });

  async function signIn(): Promise<void> {
    busy = true;
    failure = "";
    try {
      await backend.signIn();
    } catch (error) {
      console.warn("sign in", error);
      failure = signInErrorMessage(error);
    } finally {
      busy = false;
    }
  }
</script>

<section
  class="grid items-center gap-6 pt-2 sm:pt-8 md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] md:gap-10"
>
  <div class="flex flex-col gap-4">
    <h1
      class="text-4xl leading-[1.05] font-extrabold tracking-tight text-balance sm:text-5xl"
    >
      What are the US regions?
    </h1>
    <p class="max-w-md text-lg text-muted">
      Paint the 50 states into regions with the colors you're given. Then see
      the consensus regions from everyone's answers.
    </p>
    <div class="flex flex-col items-start gap-2">
      <Button
        onclick={signIn}
        disabled={busy || !session.ready || session.account !== null}
      >
        <svg
          class="h-5 w-5 rounded-full bg-white p-0.5"
          viewBox="0 0 48 48"
          aria-hidden="true"
        >
          <path
            fill="#ea4335"
            d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.9 6.2C12.4 13.7 17.7 9.5 24 9.5z"
          />
          <path
            fill="#4285f4"
            d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.2 5.6c4.2-3.9 7.1-9.6 7.1-17z"
          />
          <path
            fill="#fbbc05"
            d="M10.5 28.5c-.5-1.4-.8-2.9-.8-4.5s.3-3.1.8-4.5l-7.9-6.2C.9 16.6 0 20.2 0 24s.9 7.4 2.6 10.7l7.9-6.2z"
          />
          <path
            fill="#34a853"
            d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.2-5.6c-2.2 1.5-5.1 2.4-8.7 2.4-6.3 0-11.6-4.2-13.5-10l-7.9 6.2C6.6 42.6 14.6 48 24 48z"
          />
        </svg>
        Sign in with Google
      </Button>
      <p class="max-w-sm text-sm text-muted">
        One answer per Google account. Your answer is stored without your name
        or account.
      </p>
      {#if !backend.shared}
        <p
          class="max-w-sm rounded-xl bg-pending-soft px-3 py-2 text-sm text-pending"
          role="status"
        >
          This copy isn't connected to Firebase. Sign-in is pretend, and answers
          are saved in this browser only.
        </p>
      {/if}
      {#if failure}
        <p class="text-sm text-danger" role="alert">{failure}</p>
      {/if}
    </div>
  </div>
  <figure class="flex flex-col gap-2">
    {#if atlas}
      <GroupMap
        map={STATES_MAP}
        {atlas}
        labels={example}
        label="The Census Bureau's four regions: West, Northeast, Midwest and South"
      />
    {:else}
      <div class="aspect-[975/610] w-full rounded-2xl bg-surface-muted"></div>
    {/if}
    <figcaption class="text-sm text-muted">
      Example: the Census Bureau's four regions.
    </figcaption>
  </figure>
</section>
