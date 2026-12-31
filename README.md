# Regionally

Paint the 50 states into regions the way you see them, and see where people agree.

Sign in with Google and you're dealt a number of colors, 2 to 7, fixed by your Google account so it can't be dealt
again. Paint every state and submit, once: each Google account gets one answer, and it's final. Then you see the
results, and every later visit goes straight to them: for each number of regions up to the most colors any answer used,
the ways to divide the states that sit closest to all the answers, best first. Pick one to see it on the big map.
On the device you answered from, your map sits beside the consensus for as many regions as you had colors,
recolored to match yours as closely as it can, with how many states agree; the results open on that number of regions,
in your colors. **Share your map** copies a link to it, or on a phone opens the share sheet with that link. The link,
`/share/#<code>`, keeps the map after the `#`, so it never reaches a server, and shows it to anyone, signed in or not,
as an image to copy or save, without the consensus. Someone signed in who has answered sees it beside their own
map, recolored to match, also when the two are the same, with how many states agree once the map with more regions
merges some to have as many as the other. Pointing at a state, or tapping it, outlines and names it on both.
The code is the states' colors, in sorted-FIPS order, read as one number in base k (k colors) and written in
URL-safe base64: 9 characters for 2 colors, then 14, 17, 20, 22, and 24 for 7. Its length says how many colors there are.
Results are only shown to people who have answered, so they can't sway an answer.

An **Admin** button in the header, for admins alone, opens the admin page. It shows every answer (as a small map with its
number of colors and day) and the results, with more options: the fast method, region sizes by land area or
population, near-identical splits grouped, and every pair of states together counted the same, however small their
region. Nothing else on the site mentions it, and anyone else has only the states.

A switch on the admin page picks the **input** to try: the states, or one of two maps that aren't open yet. Each shows
the results of the states' answers as answers to that map, and **Paint a test** adds one more: **Submit test** counts the
painting as one more answer and shows it beside the results. A test starts with the account's number of colors, and the
admin can pick another, 2 to 7; going down clears what had the colors dropped, which Undo takes back. **Test counts
as** makes it weigh as much as up to 500 such answers, to see how the results would change with more like it. A test is
never sent anywhere. It is kept in the browser, one per input, until it is repainted or removed, and it is apart from
the admin's own answer, which they give on the site as anyone does.

- **Counties**: brush the regions onto all 3,142 counties with a round brush (small, medium or large); state lines are
  drawn only to find your way. **Fill the rest** paints the counties left in one step, which Undo takes back: each takes
  the color that reaches it first from the painted ones, spreading county to county across shared borders, the lower
  color winning a tie, and an island no painting reaches takes the color painted nearest to it on the globe. In a states
  answer each county has its state's color. The results count land by area, with one more option: letting the search
  move each county into any region rather than only nearby ones. Its maps have state lines over fainter county lines,
  and only state lines when small.
- **Points**: put down up to 60 points in your colors, over state lines drawn only to find your way, and drag, recolor
  or delete them; the colors spread between them as you go. Alaska, Hawaii and the lower 48 each take their colors from
  their own points alone, on their own land. A color's share of a place is how much of the land the place would take
  from that color's points if it were a point itself (natural-neighbor weights), so a point's own spot is its color,
  land closed in by points of one color is that color, and the colors blend between points of different colors. In a
  states answer each state is one point at its center, or its largest piece of land's when that is off its land. The
  results are a points map too, by **Similarity**: Median or Mean, with each region picked at least three quarters its
  color on 2% of the land or more. State lines are drawn over it and over a test's map. Points that don't show, those
  whose removal changes no color's share anywhere on land by more than 0.02, are left out when either is drawn, and only
  then: answers, tests, stored results and everything worked out from them keep every point. Median's search starts
  twice, from points all over the land and from the answer closest to all the others, and keeps the better map. Mean has
  **Tries**, how many times its search starts over, each from another place, keeping the best map: 1, 3, 5 or 9. More
  carry on from what fewer found. The map goes up once, when every start is done.

A bar shows how far along a map is that takes more than a moment to work out; the map before it stays up, faded, until
the new one is final.

`adminOnly` on a map in `web/src/lib/variants.ts` keeps it from taking answers, and `adminOnly` in
`firebase/firestore.rules` must list the same maps: the rules refuse answers to them from everyone, admins included, and
reading them from everyone but admins.

## Running it

```sh
cd web
bun install
bun dev        # http://localhost:3000
```

`bun dev` never touches the real project: it keeps everything in the browser. "Sign in with Google" signs in a
pretend local account, answers go to `localStorage`, and a red "Saved in this browser only" tag shows in the corner.
To try the admin page there, run `localStorage.setItem("regionally:local:admins", '["local-user"]')` in the console
and reload. `bun dev:emulated` runs the real code against the Auth and Firestore emulators instead. `bun export`
writes the static site, which talks to the `regionally-hafa` project, to `web/out/`.

| Command (in `web/`) | What it does |
| --- | --- |
| `bun dev` | the site at <http://localhost:3000>, kept in the browser |
| `bun dev:emulated` | the site on the Auth and Firestore emulators, at <http://localhost:3001> (needs Java) |
| `bun export` | static site into `web/out/` |
| `bun lint` | svelte-check, tsc and Biome (needs `bun install` in `functions/` too) |
| `bun run test` | unit tests (need `bun install` in `functions/` too): the analysis, the brush and the points, keeping a painter's map in view, share links, leaving out points that don't show, states answers as answers to the other maps, tests kept on the device, and the daily run's stored results against what the browser works out, and one map failing without stopping the others |
| `bun rules` | Firestore rules, `set-admin` and `restore-own-answers` tests, on the emulators (needs Java, e.g. `brew install openjdk`) |
| `bun e2e` | in Chrome, on a static build kept in the browser: the whole flow on desktop and on phones, a test on each of the admin page's inputs, nothing of it for anyone else, and the daily run's stored results shown with no search |
| `bun set-admin <email or uid>` | make an account an admin (`--remove` to undo); see below |
| `bun restore-own-answers` | tie the answers given before sharing to their accounts (`--write` to write); see below |
| `bun bench 64 256 1024` | time the analysis against the number of answers; `bun bench counties 100 1000` (or `points`) times the first result the page shows, and for the points how close the map found is to the best possible |
| `bun county-stats` | regenerate county land area and population from the Census |

| Command (in `functions/`) | What it does |
| --- | --- |
| `bun install` | the functions' own dependencies (they build against `web/`'s too) |
| `bun lint` | tsc and Biome |
| `bun run build` | bundle the functions, with the analysis from `web/src/lib`, into `functions/lib/` |
| `bun consensus` | the daily run once, against the Firestore emulator (`--force` to work out unchanged maps too); see below |
| `bun measure 1000` | time the daily run on 1,000 synthetic answers per map, with its peak memory |

## Setup

The Firebase project is `regionally-hafa` (in `.firebaserc`), and its web config is in `web/src/lib/firebase.ts`.
It is on the pay-as-you-go Blaze plan: Google sign-in, Firestore and a static site, and two Cloud Functions that work
out the results (see [Results, once a day](#results-once-a-day)).

1. Turn on Google sign-in: open
   https://console.firebase.google.com/project/regionally-hafa/authentication/providers, **Add new provider** >
   **Google**, enable it, pick a support email and save.
2. Under **Authorized domains** at
   https://console.firebase.google.com/project/regionally-hafa/authentication/settings, add `regionally.hafa.cc`.
   Keep `localhost` there for local development.
3. The database, `(default)` in nam5, already exists. Deploy the rules and indexes:

   ```sh
   firebase deploy --only firestore
   ```

4. At https://github.com/hafacc/regionally/settings/pages, set **Source** to **GitHub Actions**, enter
   `regionally.hafa.cc` as the **Custom domain**, save, and tick **Enforce HTTPS** once it is offered.
5. In the `hafa.cc` DNS zone, add a `CNAME` record from `regionally` to `hafacc.github.io`.
6. Deploy by running the deploy workflow at https://github.com/hafacc/regionally/actions/workflows/deploy.yml.
   Rules and indexes are not part of it: redeploy them with step 3.
7. Deploy the functions with the rules, from the repo root:

   ```sh
   firebase deploy --only functions,firestore
   ```

   Its predeploy installs `functions/` and `web/`, lints and bundles the functions; the first deploy also turns on
   the Cloud Functions, Cloud Build, Artifact Registry, Cloud Run and Cloud Scheduler APIs it needs.

### Making yourself an admin

Admins are marked by an `admin: true` custom claim on their Auth account. Only the Admin SDK can set it, so only
someone with access to the Google Cloud project can.

1. Sign in on the site once with your Google account, so the account exists.
2. Once per machine, log in for the Admin SDK and bill its calls to the project:

   ```sh
   gcloud auth application-default login
   gcloud auth application-default set-quota-project regionally-hafa
   ```

3. From `web/`: `bun set-admin you@gmail.com`. It takes an email or a uid (Authentication →
   Users lists both), keeps the account's other claims, and prints the result. `--remove` takes the claim away.
4. Sign out and back in on the site (or wait up to an hour for the token to refresh); an **Admin** button appears in the
   header.

No service-account key is needed or kept in the repo. `bun rules` runs the script against the Auth emulator.

### Results, once a day

`dailyConsensus`, a scheduled function (2nd gen, in `functions/src/index.ts`), runs every day at 4:00 New York time.
For each map and each number of regions from 2 to 7 it works out the consensus with the default options, as a first
visit to the results would in the browser: the states' and the counties' ranked ways by the exact method (the counties
by land area, moves kept nearby), and the points' map with the Median similarity. Each map and number of regions runs on its own worker thread. A map's results are written together, to
`variants/{map}/consensus/{k}` (the states' too), with the number of answers, the time, the code version (a hash of the
bundled analysis code) and how long each took. A map whose stored results already come from its current number of
answers and this code version is skipped, so a deploy that changes the analysis works everything out again the next
time.

The functions don't copy the analysis: `functions/src/compute.ts` imports it from `web/src/lib`, and the build bundles
it into `functions/lib/` with Bun, leaving out the Firebase SDKs, which Cloud Build installs from
`functions/package.json`. The upload is `functions/` without `bun.lock`, the sources or `node_modules` (see `ignore` in
`firebase.json`), so Cloud Build installs with npm, as it would for any Node function; with `bun.lock` there it would
expect the Functions Framework among the dependencies. `functions/lib/` is uploaded, though git ignores it.

With the default options the states' results read the stored result for the number of regions shown and show it as
"Updated <date>, from N answers", working nothing out. Before the first run they are worked out in the browser, and so
is everything else on the admin page: other options, a test, and the counties and points, whose stored results nothing
reads for now.

To run it by hand: admins get **Update the results now** on the admin page, under States, which calls
`refreshConsensusNow`, a callable function that refuses anyone without the admin claim, and says what it did with each
map, those that failed too. Or, with Google Cloud access to the project:

```sh
gcloud scheduler jobs run firebase-schedule-dailyConsensus-us-central1 --location=us-central1 --project=regionally-hafa
```

To try it locally, run `bun dev:emulated` in `web/`, answer, then run `bun consensus` in `functions/` and reload: it
writes to the Firestore emulator only (`127.0.0.1:8080`, project `demo-regionally`). The emulators run no functions, so
the admin page has no **Update the results now** there.

Both functions run in `us-central1`, next to the database (nam5), with 8 CPUs and 4 GiB, one instance at a time. The
scheduled run may take 30 minutes (Cloud Scheduler's limit), the callable an hour. On a laptop, with 1,000 synthetic
answers per map (`bun measure 1000` in `functions/`) on 8 threads:

| Map      | Time    | CPU     | Peak memory |
| -------- | ------- | ------- | ----------- |
| States   | 1 s     | 2 s     | 257 MB      |
| Counties | 9 s     | 28 s    | 839 MB      |
| Points   | 34 s    | 149 s   | 1.6 GB      |

## Keeping answers apart from accounts

An answer holds only its number of colors, its painting and its UTC day: no uid, no email, no time of day.

- `meta/answers`: `{ records }`, every answer as one string `n:N:assignment:YYYYMMDD` (its number, its number of
  colors, one digit per state in sorted-FIPS order, its day), in the order they came in. One document, so showing the
  results costs one read, whatever the number of answers. Readable by people who have answered, and by admins.
- `meta/count`: `{ count }`, the number of answers, readable when signed in, so a vote can number its answer.
- `meta/voted`: `{ voters }`, a map whose keys are SHA-256 of each voter's Google account id plus a fixed suffix, so
  deleting the Firebase account and signing in again doesn't give a second vote. No client may read it, admins
  included; only the rules do.

Voting is one transaction that appends the answer's record to `meta/answers` (with `arrayUnion`, so the client never
needs to read the answers to add one), raises `count` from n−1 to n and adds the caller's key. The rules accept each
of the three writes only as part of exactly that: the count moves by one, the records are the old ones plus one
well-formed record numbered n, and only the caller's key, absent before, is added. So an account answers once, one
batch can't add two answers, and the records can't be rewritten. The record's day may be yesterday, today or tomorrow
by the server's clock, so a device whose clock is a little off around UTC midnight can still submit. Someone else's
vote landing in between gets the transaction refused as permission denied, not as a conflict, so the client tries
again, up to 12 times, while the account still hasn't voted; 30 people submitting at once on the emulator all get
through. A signed-in person learns whether they've voted by reading `voters/{their key}`, which never exists and which
the rules allow only when the key is in `meta/voted`; nobody else's key is shown.

Counties and points keep the same three documents, and the same voter check, apart under `variants/{counties,points}/`,
with the records split over shards, since a county answer alone takes about 3.2 KB:

- `variants/{v}/shards/{i}`: `{ records }`, answers `i·size + 1` to `(i + 1)·size` in order, 250 to a shard for the
  counties and 1,500 for the points (a points answer takes at most about 560 bytes), about 800 KB either way. A county
  record holds one digit per county in sorted-FIPS order; a points record holds its points, 9 characters each. Readable
  by people who have answered that map, and by admins.
- `variants/{v}/meta/count` and `variants/{v}/meta/voted`: as `meta/count` and `meta/voted`, for that map alone.
- `variants/{v}/voters/{key}`: the voted check, for that map alone.
- `variants/{v}/consensus/{k}`, for the states too: the daily run's consensus for k regions (see
  [Results, once a day](#results-once-a-day)): `{ kind: "ways", ways }`, the ranked ways as a digit per piece with
  their losses, or `{ kind: "points", points, loss }`, with `answerCount`, `sampleSize`, `computedAt`, `version` and
  `millis`. Readable by whoever may read that map's answers; only the function writes it, through the Admin SDK.

While a map is admin only (the counties and the points, for now), every one of its documents is closed to anyone
without the admin claim, and nobody may answer it, admins included.

A vote there appends to the shard its number falls in, and the rules check it as above: the shard's records are the old
ones plus one well-formed record numbered n, so a full shard is never written again and the next vote starts the next
shard empty. Showing a map's results reads its count and then each shard: `1 + ⌈n / size⌉` reads, but full shards come
from the browser's own Firestore cache once it has them, so a return visit reads only the count and the last shard.
Voter keys hash the Google account id with a suffix per map (`:regionally-voter:counties`, …), so each map has its own
one answer per account, and one account's keys in two maps can't be matched. The number of colors hashes it with one
suffix for every map (`:regionally-colors`), so an account has the same number on each.

Your own map is also kept in your browser's `localStorage`, under your uid, so the results can set it beside the
consensus. It never leaves the device. On another device the results show the consensus alone and a shared link's page only
the shared map, each with a note that answers are anonymous and your map is in the browser you answered from.

The states answers given before sharing existed were tied back to their accounts, in `own/{uid}` (`{ record }`,
readable only by that account, written by `bun restore-own-answers`), so their owners could share them: their results
read it once and keep it in the browser from then on. Newer answers aren't tied to accounts.

What this doesn't hide:

- **The project owner.** Through the Firebase console or the Admin SDK the owner can read `meta/voted`, and
  Firestore keeps a map's keys in an order of its own, not sorted and not to be relied on, that may follow the order
  keys were added. With the answers' order that could pair keys with answers.
- **Watching live.** Someone who can read the answers (a voter or an admin) while votes come in sees each new answer
  arrive; the owner, watching `meta/voted` too, can pair each new key with each new answer.
- **Recomputing keys.** The suffix is in the public client, so anyone with a list of Google account ids (the project
  owner, from Auth) can tell which accounts voted, though not what they answered.
- **Firestore's own metadata.** Each document's update time is exact, and the project owner can line up the update
  history of `meta/answers` or a shard with Auth's last-sign-in times in the console or logs.
- **Colors dealt.** The number of colors comes from a hash of the account's Google account id and a fixed suffix,
  which the rules check. Anyone with a list of Google account ids (the project owner, from Auth) can work out each
  account's number of colors, which narrows its answer down to the ones with that number.
- **Shared links.** A link holds the sharer's map, so anyone who gets it and can read the answers can tell which
  answer is the sharer's.
- **Size.** Each of `meta/answers` and the voted maps is one document, capped at 1 MiB by Firestore. A record or a key
  takes about 70 bytes, so the states fill up at about 14,000 answers, and the voted map caps the counties and the
  points at about 14,000 answers each, their shards notwithstanding. At the cap every vote is refused, and the paint
  page says the answer store is full; going further would mean splitting the voted map too. Votes are also limited to
  about one a second, Firestore's sustained rate for one document.

## Data

`web/src/lib/data/county-stats.json` is made by `web/scripts/county-stats.ts`; states' land area and population are
their counties' sums. Geometry is `us-atlas` 3.0.1 (`states-albers-10m.json`). DC is part of Maryland: it is drawn
and colored with Maryland, and its land area and population count toward Maryland's.

## Deploy

`.github/workflows/build.yml` gates every push and PR: lint (the functions' too), unit tests, the rules tests on the
emulators, and the static build. `deploy.yml` runs only by hand: it reuses the build with `upload-pages: true` and
publishes `web/out` to GitHub Pages. `automerge.yml` squash-merges Dependabot PRs once the build passes. The site is
served at `regionally.hafa.cc` (`web/static/CNAME`), at the root, so no `VITE_BASE_PATH`. The functions, rules and
indexes are deployed by hand (`firebase deploy --only functions,firestore`).

## License

MIT — see [LICENSE](./LICENSE).
