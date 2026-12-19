// Compares the desired Location (from locations.toml) with the one on Google
// and returns the fields that differ, keyed by their `updateMask` path.

import type { Location, TimePeriod } from "./gbp";

export interface Change {
  field: string; // updateMask path
  current: string;
  desired: string;
}

const norm = (s: string | undefined) => (s ?? "").normalize("NFC").replace(/[’`´]/g, "'").replace(/\s+/g, " ").trim();

/** "+49 6298 2999", "06298 2999", "+4962982999" → "4962982999" */
export function normPhone(p: string | undefined, countryCode = "49") {
  let d = (p ?? "").replace(/^\+/, "00").replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  else if (d.startsWith("0")) d = countryCode + d.slice(1);
  return d;
}

const normUrl = (u: string | undefined) => (u ?? "").trim().toLowerCase().replace(/\/+$/, "");

function hoursKey(periods: TimePeriod[] | undefined) {
  const t = (x: { hours?: number; minutes?: number }) =>
    `${String(x.hours ?? 0).padStart(2, "0")}:${String(x.minutes ?? 0).padStart(2, "0")}`;
  return (periods ?? [])
    .map((p) => `${p.openDay.slice(0, 2)} ${t(p.openTime)}-${p.closeDay === p.openDay ? "" : p.closeDay.slice(0, 2) + " "}${t(p.closeTime)}`)
    .sort()
    .join(", ");
}

function addressKey(a: Location["storefrontAddress"], only?: Location["storefrontAddress"]) {
  if (!a) return "";
  // Only compare parts we manage; Google may fill in others (e.g. administrativeArea).
  // "Hauptstraße 1" and "Hauptstr. 1" are the same address.
  const street = (l: string) => norm(l).replace(/(str)(a(ß|ss)e|\.)/gi, "$1.");
  const parts: string[] = [(a.addressLines ?? []).map(street).join(" / "), norm(a.postalCode), norm(a.locality)];
  if (only?.sublocality) parts.push(norm(a.sublocality));
  parts.push(a.regionCode ?? "");
  return parts.join(", ");
}

export function diffLocation(current: Location, desired: Location): Change[] {
  const changes: Change[] = [];
  const add = (field: string, cur: string, want: string, equal = cur === want) => {
    if (!equal) changes.push({ field, current: cur || "—", desired: want || "—" });
  };

  add("title", current.title ?? "", desired.title ?? "", norm(current.title) === norm(desired.title));

  const curPhone = current.phoneNumbers?.primaryPhone ?? "";
  const wantPhone = desired.phoneNumbers?.primaryPhone ?? "";
  add("phoneNumbers", curPhone, wantPhone, normPhone(curPhone) === normPhone(wantPhone));

  const catKey = (c: Location["categories"]) =>
    [c?.primaryCategory?.name ?? "", ...[...(c?.additionalCategories ?? []).map((x) => x.name)].sort()].join(" + ");
  add("categories", catKey(current.categories), catKey(desired.categories));

  add(
    "storefrontAddress",
    addressKey(current.storefrontAddress, desired.storefrontAddress),
    addressKey(desired.storefrontAddress, desired.storefrontAddress),
  );

  // An empty website in the config means "not managed", never "delete it".
  if (desired.websiteUri !== undefined)
    add("websiteUri", current.websiteUri ?? "", desired.websiteUri ?? "", normUrl(current.websiteUri) === normUrl(desired.websiteUri));

  if (desired.regularHours) add("regularHours", hoursKey(current.regularHours?.periods), hoursKey(desired.regularHours.periods));

  if (desired.profile?.description !== undefined)
    add("profile.description", current.profile?.description ?? "", desired.profile.description, norm(current.profile?.description) === norm(desired.profile.description));

  return changes;
}
