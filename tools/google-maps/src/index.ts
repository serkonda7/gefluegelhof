#!/usr/bin/env bun
// Syncs the vending machine listings in locations.toml with Google Maps
// (Google Business Profile). Run `bun run gbp help` for usage.

import { parseArgs } from "node:util";
import { join } from "node:path";
import { authorize, hasCredentials, tokenFile } from "./auth";
import { buildListings, loadConfig, type Listing } from "./config";
import { diffLocation } from "./diff";
import {
  createLocation,
  getCategories,
  listAccounts,
  listLocations,
  patchLocation,
  searchCategories,
  searchGoogleLocations,
  type Location,
} from "./gbp";
import { distance, placesEnabled, searchPlaces } from "./places";

const USAGE = `Usage: bun run gbp <command> [options]

Commands:
  check              Compare locations.toml with Google (read-only). Default.
  sync               Create missing / update changed listings. Dry run unless --apply
                     (the dry run still lets Google validate every change).
  auth               Sign in with Google and store a refresh token.
  accounts           List the Business Profile accounts you can access.
  categories <text>  Search category ids, e.g. "categories Eier".

Options:
  --config <file>    Data file (default: locations.toml next to package.json)
  --account <name>   Account, e.g. accounts/123 (default: $GBP_ACCOUNT, or your only account)
  --only <id>        Only handle this machine id (repeatable)
  --apply            sync: really write to Google
  --yes              sync: do not ask for confirmation
  --force-create     sync: create even if Google already has a matching listing
`;

const { values: opts, positionals } = parseArgs({
  args: Bun.argv.slice(2),
  allowPositionals: true,
  options: {
    config: { type: "string" },
    account: { type: "string" },
    only: { type: "string", multiple: true },
    apply: { type: "boolean", default: false },
    yes: { type: "boolean", default: false },
    "force-create": { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
});

const [command = "check", ...rest] = positionals;
const configPath = opts.config ?? join(import.meta.dir, "..", "locations.toml");

const c = {
  bold: (s: string) => `\x1b[1m${s}\x1b[0m`,
  dim: (s: string) => `\x1b[2m${s}\x1b[0m`,
  red: (s: string) => `\x1b[31m${s}\x1b[0m`,
  green: (s: string) => `\x1b[32m${s}\x1b[0m`,
  yellow: (s: string) => `\x1b[33m${s}\x1b[0m`,
};
const fmtAddress = (l: Location) => {
  const a = l.storefrontAddress;
  return a ? `${(a.addressLines ?? []).join(", ")}, ${a.postalCode ?? ""} ${a.locality ?? ""}`.trim() : "—";
};

async function resolveAccount(): Promise<string> {
  const explicit = opts.account ?? process.env.GBP_ACCOUNT;
  if (explicit) return explicit.startsWith("accounts/") ? explicit : `accounts/${explicit}`;
  const accounts = await listAccounts();
  if (accounts.length === 1) return accounts[0]!.name;
  if (accounts.length === 0) throw new Error("This Google user has no Business Profile account.");
  throw new Error(
    `Several accounts found – pick one with --account or GBP_ACCOUNT:\n` +
      accounts.map((a) => `  ${a.name}  ${a.accountName ?? ""} (${a.type ?? "?"})`).join("\n"),
  );
}

async function run(mode: "check" | "sync"): Promise<number> {
  const cfg = await loadConfig(configPath);
  let listings = buildListings(cfg);
  if (opts.only?.length) {
    const unknown = opts.only.filter((id) => !listings.some((l) => l.id === id));
    if (unknown.length) throw new Error(`Unknown machine id(s): ${unknown.join(", ")}`);
    listings = listings.filter((l) => opts.only!.includes(l.id));
  }
  const apply = mode === "sync" && opts.apply;
  let issues = 0;

  console.log(c.bold(`${cfg.business.name} – ${listings.length} vending machine listing(s) from ${configPath}`));
  if (mode === "sync") console.log(apply ? c.yellow("Mode: APPLY – changes are written to Google") : c.dim("Mode: dry run (validate only)"));

  // 1. Local data
  console.log(c.bold("\n== Data file"));
  for (const l of listings) {
    if (l.problems.length) {
      issues++;
      console.log(`${c.red("✗")} ${l.id}: ${l.problems.join("; ")}`);
    } else console.log(`${c.green("✓")} ${l.id}: ${l.location.title}, ${fmtAddress(l.location)}`);
  }

  // 2. Public Google Maps (Places API, optional)
  if (placesEnabled()) {
    console.log(c.bold("\n== Public Google Maps search (Places API)"));
    for (const l of listings) {
      const a = l.location.storefrontAddress!;
      const street = l.problems.some((p) => p.startsWith("street")) ? "" : `${a.addressLines?.[0]} `;
      const query = `${l.location.title} ${street}${a.postalCode} ${a.locality}`;
      try {
        const places = await searchPlaces(query, l.location.latlng);
        console.log(`${l.id}: ${places.length ? "" : c.yellow("nothing found")} ${c.dim(`(“${query}”)`)}`);
        for (const p of places) {
          const dist = l.location.latlng && p.location ? ` ${Math.round(distance(l.location.latlng, p.location))} m away` : "";
          console.log(
            `   • ${p.displayName?.text ?? "?"} – ${p.formattedAddress ?? "?"} [${p.primaryTypeDisplayName?.text ?? "?"}${p.businessStatus && p.businessStatus !== "OPERATIONAL" ? ", " + p.businessStatus : ""}]${dist}\n     ${c.dim(p.googleMapsUri ?? "")}`,
          );
        }
      } catch (e) {
        issues++;
        console.log(`${c.red("✗")} ${l.id}: ${(e as Error).message}`);
      }
    }
  } else console.log(c.dim("\n(Set GOOGLE_MAPS_API_KEY to also search the public Google Maps listings.)"));

  // 3. Google Business Profile
  if (!(await hasCredentials())) {
    console.log(
      c.yellow(`\nGoogle Business Profile skipped: not signed in.`) +
        c.dim(` Set GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET and run \`bun run gbp auth\` (token: ${tokenFile()}).`),
    );
    return mode === "sync" ? 1 : issues ? 1 : 0;
  }

  const account = await resolveAccount();
  console.log(c.bold(`\n== Google Business Profile (${account})`));

  const categoryIds = [
    ...new Set(
      listings.flatMap((l) =>
        [l.location.categories?.primaryCategory, ...(l.location.categories?.additionalCategories ?? [])]
          .map((x) => x?.name ?? "")
          .filter((n) => n.startsWith("gcid:")),
      ),
    ),
  ];
  const known = await getCategories(categoryIds, cfg.business.region_code, cfg.business.language_code);
  for (const id of categoryIds) {
    const cat = known.find((k) => k.name === id || k.name === `categories/${id}`);
    if (cat) console.log(`${c.green("✓")} category ${id} = ${cat.displayName}`);
    else {
      issues++;
      console.log(`${c.red("✗")} category ${id} does not exist – find one with \`bun run gbp categories <text>\``);
      for (const l of listings)
        if (JSON.stringify(l.location.categories).includes(`"${id}"`)) l.problems.push(`unknown category ${id}`);
    }
  }

  const existing = await listLocations(account);
  const byStoreCode = new Map(existing.filter((l) => l.storeCode).map((l) => [l.storeCode!, l]));

  type Action = { listing: Listing; kind: "create" } | { listing: Listing; kind: "patch"; name: string; mask: string[] };
  const actions: Action[] = [];

  for (const l of listings) {
    const cur = byStoreCode.get(l.id);
    console.log(`\n${c.bold(l.id)}`);
    if (cur) {
      const m = cur.metadata ?? {};
      const flags = [
        m.hasVoiceOfMerchant ? c.green("verified") : c.yellow("not verified – no edits are public until it is"),
        m.hasPendingEdits && c.yellow("edits pending review"),
        m.hasGoogleUpdated && c.yellow("Google suggested changes – review them in Business Profile"),
        m.duplicateLocation && c.red(`marked as duplicate of ${m.duplicateLocation}`),
        cur.openInfo?.status && cur.openInfo.status !== "OPEN" && c.red(cur.openInfo.status),
      ].filter(Boolean);
      console.log(`  ${cur.name} – ${cur.title}, ${fmtAddress(cur)}`);
      console.log(`  ${flags.join(", ")}`);
      if (m.mapsUri) console.log(`  ${c.dim(m.mapsUri)}`);
      if (m.duplicateLocation || (cur.openInfo?.status && cur.openInfo.status !== "OPEN")) issues++;

      const changes = diffLocation(cur, l.location);
      if (!changes.length) {
        console.log(`  ${c.green("✓ in sync")}`);
        continue;
      }
      issues++;
      for (const ch of changes) console.log(`  ${c.yellow("~")} ${ch.field}: ${ch.current}  →  ${ch.desired}`);
      if (changes.some((ch) => ch.field === "storefrontAddress") && m.hasVoiceOfMerchant)
        console.log(`  ${c.yellow("!")} changing the address of a verified listing can require re-verification`);
      if (l.problems.length) console.log(`  ${c.red("skipped:")} fix the data file first`);
      else actions.push({ listing: l, kind: "patch", name: cur.name!, mask: changes.map((ch) => ch.field) });
    } else {
      issues++;
      console.log(`  ${c.yellow("not in your Business Profile account")}`);
      if (l.problems.length) {
        console.log(`  ${c.red("skipped:")} fix the data file first`);
        continue;
      }
      const matches = await searchGoogleLocations(l.location);
      if (matches.length) {
        console.log(`  Google Maps already has similar listing(s):`);
        for (const g of matches) {
          console.log(`   • ${g.location.title} – ${fmtAddress(g.location)} ${c.dim(g.location.metadata?.mapsUri ?? g.name)}`);
          if (g.requestAdminRightsUri) console.log(`     claim / request access: ${g.requestAdminRightsUri}`);
        }
        if (!opts["force-create"]) {
          console.log(`  ${c.yellow("skipped:")} claim the existing listing instead, or use --force-create`);
          continue;
        }
      }
      actions.push({ listing: l, kind: "create" });
    }
  }

  // Listings in the account that the data file does not know about (info only).
  const managed = new Set(buildListings(cfg).map((l) => l.id));
  const unmanaged = existing.filter((l) => !l.storeCode || !managed.has(l.storeCode));
  if (unmanaged.length && !opts.only?.length) {
    console.log(c.dim(`\nOther listings in ${account} (not touched):`));
    for (const l of unmanaged) console.log(c.dim(`  ${l.name} – ${l.title} [${l.storeCode ?? "no store code"}], ${fmtAddress(l)}`));
  }

  if (mode === "check") {
    console.log(issues ? c.yellow(`\n${issues} issue(s). Run \`bun run sync\` to fix what can be fixed.`) : c.green("\nAll listings in sync."));
    return issues ? 1 : 0;
  }

  // 4. Sync
  if (!actions.length) {
    console.log(c.green("\nNothing to create or update."));
    return issues ? 1 : 0;
  }
  console.log(c.bold(`\n== ${apply ? "Applying" : "Validating"} ${actions.length} change(s)`));
  if (apply && !opts.yes && process.stdin.isTTY) {
    const answer = prompt(`Write ${actions.length} change(s) to Google? [y/N]`);
    if (!/^y(es)?$/i.test(answer ?? "")) {
      console.log("Aborted.");
      return 1;
    }
  }

  let failed = 0;
  for (const a of actions) {
    const label = a.kind === "create" ? "create" : `update ${a.mask.join(", ")}`;
    try {
      if (a.kind === "create") {
        const requestId = `${a.listing.id}-${Bun.hash(JSON.stringify(a.listing.location)).toString(36)}`;
        const res = await createLocation(account, a.listing.location, { validateOnly: !apply, requestId });
        console.log(`${c.green("✓")} ${a.listing.id}: ${label} ${apply ? `→ ${res.name}` : "valid"}`);
        if (apply) console.log(`  Next: verify the new listing in Business Profile (postcard / video), or it will not appear on Maps.`);
      } else {
        await patchLocation(a.name, a.listing.location, a.mask, !apply);
        console.log(`${c.green("✓")} ${a.listing.id}: ${label} ${apply ? "done" : "valid"}`);
      }
    } catch (e) {
      failed++;
      console.log(`${c.red("✗")} ${a.listing.id}: ${label} failed\n  ${(e as Error).message}`);
      const details = (e as { details?: unknown }).details;
      if (details) console.log(c.dim(`  ${JSON.stringify(details)}`));
    }
  }
  if (!apply && !failed) console.log(c.dim("\nDry run OK. Run again with --apply to write the changes."));
  return failed ? 1 : 0;
}

async function main(): Promise<number> {
  if (opts.help || command === "help") {
    console.log(USAGE);
    return 0;
  }
  switch (command) {
    case "check":
    case "sync":
      return run(command);
    case "auth":
      await authorize();
      return 0;
    case "accounts":
      for (const a of await listAccounts())
        console.log(`${a.name}\t${a.accountName ?? ""}\t${a.type ?? ""}\t${a.role ?? ""}\t${a.verificationState ?? ""}`);
      return 0;
    case "categories": {
      const q = rest.join(" ");
      if (!q) throw new Error("Usage: bun run gbp categories <text>");
      const cats = await searchCategories(q);
      for (const cat of cats) console.log(`${cat.name.replace(/^categories\//, "")}\t${cat.displayName ?? ""}`);
      if (!cats.length) console.log("No categories found.");
      return 0;
    }
    default:
      console.error(USAGE);
      return 2;
  }
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(c.red(`Error: ${(e as Error).message}`));
    process.exit(1);
  },
);
