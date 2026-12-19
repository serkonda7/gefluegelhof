# Google Maps sync for the vending machines

Bun + TypeScript script that reads the business data and vending machine
addresses from [`locations.toml`](locations.toml) and checks, creates or
updates the matching listings on Google Maps through the Google Business
Profile APIs.

```sh
cd tools/google-maps
bun install
bun run check                 # read-only report (exit code 1 if anything is off)
bun run sync                  # dry run: Google validates every change, nothing is written
bun run sync --apply          # create missing listings / update changed fields
bun run gbp categories Eier   # look up category ids
bun run gbp help
```

## What it does

1. **Data file** – loads `locations.toml`, applies `[defaults]` to each
   `[[machines]]` entry and reports anything still marked `TODO`. Machines with
   missing data are never sent to Google.
2. **Public Google Maps** (optional, `GOOGLE_MAPS_API_KEY`) – searches the
   Places API for each machine, so you see what customers find, even before
   Business Profile access is approved.
3. **Business Profile** – checks that the category ids exist, lists the
   listings in your account and matches them by **store code** (= the machine
   `id`). For each machine:
   - found → shows verification status, Maps link, pending/Google edits, and a
     field-by-field diff (title, phone, categories, address, website, hours,
     description); `sync` patches only the differing fields.
   - not found → searches Google Maps for an existing listing at that address.
     If one exists, it prints the claim link and does **not** create a
     duplicate (override with `--force-create`); otherwise `sync` creates it.

Listings in the account that are not in the TOML file are listed but never
touched. An empty `website` (or a missing `hours`) means "not managed" – it is
never deleted on Google.

## One-time setup

1. Google Cloud Console → new project → enable
   **My Business Account Management API** and
   **My Business Business Information API**
   (and **Places API (New)** for the optional public search).
2. **Request Business Profile API access** for the project
   (Google's "GBP API contact form"). Until Google approves it the quota is 0
   and calls fail with 429 – the script prints a hint.
3. OAuth consent screen (External, add yourself as test user), then create an
   **OAuth client ID of type "Desktop app"**.
4. `cp .env.example .env` and fill in `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`
   (Bun loads `.env` automatically).
5. `bun run gbp auth` – sign in with the Google account that owns or manages
   the business. The refresh token is stored in
   `~/.config/gabels-gefluegelhof/gbp-token.json` (override with
   `GBP_TOKEN_FILE`, or pass it as `GBP_REFRESH_TOKEN`).
6. If the account manages several businesses: `bun run gbp accounts` and set
   `GBP_ACCOUNT`.

## Before the first `sync --apply`

- Fill in the street of each machine in `locations.toml` (optionally
  `latitude`/`longitude` to pin the marker) and decide on `hours`.
- Check the category: `bun run gbp categories Eier` / `… Automat`, then set
  `primary_category`. `check` tells you if the id does not exist.
- Google's guidelines require the real-world name from the machine's sign as
  title; do not add the town name unless it is on the sign. Unstaffed points
  of sale can be rejected or suspended by Google if they look like keyword
  spam – one listing per physical machine, accurate address.
- New listings must be **verified** (postcard, phone or video) in the Business
  Profile UI before they show up on Maps. Changing the address of a verified
  listing can trigger re-verification; the script warns about this.

## Security

This folder lies inside the GitHub Pages root, so everything committed here is
publicly served. Keep secrets in `.env` (git-ignored) or the token file under
`~/.config` – never in the repository.
