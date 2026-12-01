# Regionally

Paint the 50 states into regions the way you see them, and see where people agree.

Sign in with Google and you're dealt a number of colors, 2 to 7, fixed by your Google account so it can't be dealt
again. Paint every state and submit, once: each Google account gets one answer, and it's final. Then you see the
results, and every later visit goes straight to them: for each number of groups, the ways to divide the states that
sit closest to all the answers, best first. Pick one to see it on the big map. Results are only shown to people who
have answered, so they can't sway an answer.

Admins also see every answer (as a small map with its number of colors and day) and can switch the results to the
fast method and weight groups by land area or population.

## Running it

```sh
cd web
bun install
bun dev        # http://localhost:3000
```

`bun dev` never touches the real project: it keeps everything in the browser. "Sign in with Google" signs in a
pretend local account, answers go to `localStorage`, and a red "Saved in this browser only" tag shows in the corner.
To try the admin view there, run `localStorage.setItem("regionally:local:admins", '["local-user"]')` in the console
and reload. `bun dev:emulated` runs the real code against the Auth and Firestore emulators instead. `bun export`
writes the static site, which talks to the `regionally-hafa` project, to `web/out/`.

| Command (in `web/`) | What it does |
| --- | --- |
| `bun dev` | the site at <http://localhost:3000>, kept in the browser |
| `bun dev:emulated` | the site on the Auth and Firestore emulators, at <http://localhost:3001> (needs Java) |
| `bun export` | static site into `web/out/` |
| `bun lint` | svelte-check, tsc and Biome |
| `bun run test` | unit tests: VI, both methods, the summary, the hashed sample, two-camp checks |
| `bun rules` | Firestore rules and `set-admin` tests, on the emulators (needs Java, e.g. `brew install openjdk`) |
| `bun e2e` | in Chrome, on a static build kept in the browser: the whole flow on desktop and on phones |
| `bun set-admin <email or uid>` | make an account an admin (`--remove` to undo); see below |
| `bun bench 64 256 1024` | time the analysis against the number of answers |
| `bun county-stats` | regenerate county land area and population from the Census |

## Setup

The Firebase project is `regionally-hafa` (in `.firebaserc`), and its web config is in `web/src/lib/firebase.ts`.
Everything runs on the free Spark plan: Google sign-in, Firestore and a static site, with no Cloud Functions.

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

What this doesn't hide:

- **The project owner.** Through the Firebase console or the Admin SDK the owner can read `meta/voted`, and
  Firestore keeps a map's keys in an order of its own, not sorted and not to be relied on, that may follow the order
  keys were added. With the answers' order that could pair keys with answers.
- **Watching live.** Someone who can read the answers (a voter or an admin) while votes come in sees each new answer
  arrive; the owner, watching `meta/voted` too, can pair each new key with each new answer.
- **Recomputing keys.** The suffix is in the public client, so anyone with a list of Google account ids (the project
  owner, from Auth) can tell which accounts voted, though not what they answered.
- **Firestore's own metadata.** Each document's update time is exact, and the project owner can line up
  `meta/answers`' update history with Auth's last-sign-in times in the console or logs.
- **Colors dealt.** The number of colors comes from a hash of the account's Google account id and a fixed suffix,
  which the rules check. Anyone with a list of Google account ids (the project owner, from Auth) can work out each
  account's number of colors, which narrows its answer down to the ones with that number.
- **Size.** Each of `meta/answers` and `meta/voted` is one document, capped at 1 MiB by Firestore. A record or a key
  takes about 70 bytes, so both fill up at about 14,000 answers. At the cap every vote is refused, and the paint page
  says the answer store is full; going further would mean splitting the records over more documents. Votes are also
  limited to about one a second, Firestore's sustained rate for one document.

## How results are computed

An answer is a grouping of the 50 states. Every answer counts toward every k, whatever its number of colors. A
state's weight is 1, its land area (2025 Census Gazetteer ALAND) or its population (Census 2025 estimate), each
summed from its counties (Maryland's with DC's). Losses are in bits. There are two methods: everyone sees the exact
one; the admin view can switch to the fast one and change the weighting.

**Exact.** A grouping's loss is its mean variation of information (VI) to the answers, from the weighted contingency
table. It reads every answer up to 1,024; past that, the 1,024 with the lowest hash of answer id + map id, so the sample
changes only when a new answer's hash makes the cut.

**Fast.** It keeps one running total per pair of states, over every answer: an answer adds `log2(W / W_g)` to
each pair it puts in the same group `g` (W the map's weight, W_g the group's), the information one state's group gives
about the other's. A pair together in a small group counts more than a pair together in a big one. Folding an answer
in is one pass over its pairs; after that nothing reads the answers again. With `S` the mean of the totals, `p` the
state shares and `P_h` the grouping's group shares, the loss is

`loss = sum_i p_i S_ii - sum_h (1 / P_h) sum_{i,j in h} p_i p_j S_ij`

For one answer, that is the chance that two states drawn from the same candidate group are split by the answer, each
split charged the bits of the answer's group it breaks. It is zero exactly when every candidate group sits inside one
of the answer's groups. Why this loss:

- It is weighted kernel k-means on the summary, which is a sum of positive semidefinite matrices. Merging two groups
  never lowers it, so with k fixed it doesn't reward lumping states together.
- The second term is a sum of perspectives of convex functions, so the loss is concave in how a set of alike states is
  split between groups: moving all of them beats splitting them. In a clean two-camp case it picks one camp's line,
  never one partway between.
- A 2-color answer still says which pairs belong apart, so it informs the 3- and 4-group results too.
- Scoring a move is O(1) and applying it O(states), however many answers there are.

**Searching.** Each state gets a position from the summary (a spectral embedding: the top eigenvectors of the
centered summary), so states people group together sit close. Starts are read off the positions by weighted k-means;
from ways found, large jumps swap two groups inside a ball of states near a random state (from one state to half the
map), and every start or jump is polished by single-state moves. Groupings that differ in at most 1% of the states (2
at least) are one way, kept at its lowest loss. The exact search also starts from the fast method's ways.

**In the browser.** Results are worked out on the results page, in a Web Worker, from every answer. The worker
works out only what the page asks for (one method, weighting and k at a time) and keeps it, so switching back is
instant. The exact method also runs the fast one first, since it starts from its ways.

**Listing.** Each method lists up to 10 of the ways it found, lowest loss first, skipping any that differ from a better
one listed in fewer than 3% of the states (2 at least), so each listed way draws a clearly different line.

## Data

`web/src/lib/data/county-stats.json` is made by `web/scripts/county-stats.ts`; states' land area and population are
their counties' sums. Geometry is `us-atlas` 3.0.1 (`states-albers-10m.json`). DC is part of Maryland: it is drawn
and colored with Maryland, and its land area and population count toward Maryland's.

## Deploy

`.github/workflows/build.yml` gates every push and PR: lint, unit tests, the rules tests on the emulators, and the
static build. `deploy.yml` runs only by hand: it reuses the build with `upload-pages: true` and publishes `web/out` to
GitHub Pages. `automerge.yml` squash-merges Dependabot PRs once the build passes. The site is served at
`regionally.hafa.cc` (`web/static/CNAME`), at the root, so no `VITE_BASE_PATH`. Rules and indexes are deployed by hand
(`firebase deploy --only firestore`).

## License

MIT — see [LICENSE](./LICENSE).
