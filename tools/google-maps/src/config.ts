// Reads locations.toml and turns it into Google Business Profile `Location`
// objects (Business Information API v1).

import type { Location, TimePeriod } from "./gbp";

const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
type Day = (typeof DAYS)[number];

export type Hours = "24/7" | Partial<Record<Day, string[]>>;

export interface Address {
  street: string;
  postal_code: string;
  locality: string;
  sublocality?: string;
}

export interface Business {
  name: string;
  owner?: string;
  phone: string;
  website?: string;
  language_code: string;
  region_code: string;
  administrative_area?: string;
  address: Address;
}

/** Fields that `[defaults]` may set and each machine may override. */
export interface ListingFields {
  title?: string;
  phone?: string;
  website?: string;
  primary_category?: string;
  additional_categories?: string[];
  description?: string;
  hours?: Hours;
}

export interface Machine extends ListingFields, Address {
  id: string;
  enabled?: boolean;
  latitude?: number;
  longitude?: number;
}

export interface Config {
  business: Business;
  defaults: ListingFields;
  machines: Machine[];
}

/** A machine with defaults applied, plus the Location Google should have. */
export interface Listing {
  id: string;
  machine: Machine;
  location: Location;
  /** Problems that block creating/updating this listing. */
  problems: string[];
}

export async function loadConfig(path: string): Promise<Config> {
  const file = Bun.file(path);
  if (!(await file.exists())) throw new Error(`Config not found: ${path}`);
  let raw: unknown;
  try {
    raw = Bun.TOML.parse(await file.text());
  } catch (e) {
    throw new Error(`${path}: invalid TOML: ${(e as Error).message}`);
  }
  const cfg = raw as Partial<Config>;
  const errors: string[] = [];
  if (!cfg.business) errors.push("[business] is missing");
  else {
    for (const k of ["name", "phone", "language_code", "region_code"] as const)
      if (!cfg.business[k]) errors.push(`business.${k} is missing`);
  }
  if (!Array.isArray(cfg.machines) || cfg.machines.length === 0) errors.push("no [[machines]] defined");
  const ids = new Set<string>();
  for (const [i, m] of (cfg.machines ?? []).entries()) {
    if (!m.id) errors.push(`machines[${i}].id is missing`);
    else if (ids.has(m.id)) errors.push(`duplicate machine id ${m.id}`);
    else if (m.id.length > 64) errors.push(`${m.id}: id longer than 64 characters (store code limit)`);
    ids.add(m.id);
  }
  if (errors.length) throw new Error(`${path}:\n  - ${errors.join("\n  - ")}`);
  return { business: cfg.business!, defaults: cfg.defaults ?? {}, machines: cfg.machines! };
}

const isTodo = (v: unknown) => typeof v === "string" && (v.trim() === "" || /\bTODO\b/i.test(v));

export function buildListings(cfg: Config): Listing[] {
  return cfg.machines
    .filter((m) => m.enabled !== false)
    .map((m) => {
      const f: ListingFields = { ...cfg.defaults, ...stripUndefined(m) };
      const b = cfg.business;
      const problems: string[] = [];

      for (const k of ["street", "postal_code", "locality"] as const)
        if (isTodo(m[k])) problems.push(`${k} not set`);
      if (isTodo(f.title)) problems.push("title not set");
      if (isTodo(f.primary_category)) problems.push("primary_category not set");
      else if (!f.primary_category!.startsWith("gcid:"))
        problems.push(`primary_category must be a category id like "gcid:…", got "${f.primary_category}"`);
      if ((m.latitude === undefined) !== (m.longitude === undefined))
        problems.push("set both latitude and longitude, or neither");

      const phone = f.phone ?? b.phone;
      const website = f.website ?? b.website;

      let regularHours: Location["regularHours"];
      if (f.hours !== undefined) {
        try {
          regularHours = { periods: toPeriods(f.hours) };
        } catch (e) {
          problems.push(`hours: ${(e as Error).message}`);
        }
      }

      const location: Location = {
        title: f.title?.trim(),
        storeCode: m.id,
        languageCode: b.language_code,
        phoneNumbers: { primaryPhone: phone },
        categories: {
          primaryCategory: { name: f.primary_category ?? "" },
          additionalCategories: (f.additional_categories ?? []).map((name) => ({ name })),
        },
        storefrontAddress: {
          regionCode: b.region_code,
          languageCode: b.language_code,
          postalCode: m.postal_code,
          administrativeArea: b.administrative_area,
          locality: m.locality,
          sublocality: m.sublocality,
          addressLines: [m.street],
        },
        ...(website ? { websiteUri: website } : {}),
        ...(regularHours ? { regularHours } : {}),
        ...(f.description ? { profile: { description: f.description } } : {}),
        ...(m.latitude !== undefined && m.longitude !== undefined
          ? { latlng: { latitude: m.latitude, longitude: m.longitude } }
          : {}),
        openInfo: { status: "OPEN" },
      };
      if (f.description && f.description.length > 750) problems.push("description longer than 750 characters");
      if (f.description && /https?:\/\//.test(f.description)) problems.push("description must not contain URLs");

      return { id: m.id, machine: m, location, problems };
    });
}

function toPeriods(hours: Hours): TimePeriod[] {
  const day = (d: Day) => d.toUpperCase() as TimePeriod["openDay"];
  if (hours === "24/7") {
    return DAYS.map((d) => ({ openDay: day(d), openTime: {}, closeDay: day(d), closeTime: { hours: 24 } }));
  }
  if (typeof hours !== "object" || hours === null) throw new Error(`expected "24/7" or a table of days`);
  const periods: TimePeriod[] = [];
  for (const [key, ranges] of Object.entries(hours)) {
    const d = key.toLowerCase() as Day;
    if (!DAYS.includes(d)) throw new Error(`unknown day "${key}"`);
    if (!Array.isArray(ranges)) throw new Error(`${key}: expected a list like ["06:00-22:00"]`);
    for (const r of ranges) {
      const m = /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/.exec(r);
      if (!m) throw new Error(`${key}: "${r}" is not like "06:00-22:00"`);
      const [oh, om, ch, cm] = m.slice(1).map(Number) as [number, number, number, number];
      if (oh > 23 || om > 59 || ch > 24 || cm > 59 || (ch === 24 && cm > 0))
        throw new Error(`${key}: "${r}" is not a valid time range`);
      const open = oh * 60 + om;
      const close = ch * 60 + cm;
      // A range like 22:00-02:00 ends on the next day.
      const closeDay = close <= open ? DAYS[(DAYS.indexOf(d) + 1) % 7]! : d;
      periods.push({ openDay: day(d), openTime: time(oh, om), closeDay: day(closeDay), closeTime: time(ch, cm) });
    }
  }
  return periods;
}

const time = (hours: number, minutes: number) => ({
  ...(hours ? { hours } : {}),
  ...(minutes ? { minutes } : {}),
});

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}
