// Minimal client for the Google Business Profile APIs:
//   - Account Management API   (mybusinessaccountmanagement.googleapis.com)
//   - Business Information API (mybusinessbusinessinformation.googleapis.com)

import { getAccessToken } from "./auth";

const AM = "https://mybusinessaccountmanagement.googleapis.com/v1";
const BI = "https://mybusinessbusinessinformation.googleapis.com/v1";

export interface TimeOfDay {
  hours?: number;
  minutes?: number;
}
export interface TimePeriod {
  openDay: "MONDAY" | "TUESDAY" | "WEDNESDAY" | "THURSDAY" | "FRIDAY" | "SATURDAY" | "SUNDAY";
  openTime: TimeOfDay;
  closeDay: TimePeriod["openDay"];
  closeTime: TimeOfDay;
}
export interface PostalAddress {
  regionCode: string;
  languageCode?: string;
  postalCode?: string;
  administrativeArea?: string;
  locality?: string;
  sublocality?: string;
  addressLines?: string[];
}
export interface Category {
  name: string;
  displayName?: string;
}
export interface Location {
  name?: string;
  title?: string;
  storeCode?: string;
  languageCode?: string;
  phoneNumbers?: { primaryPhone?: string; additionalPhones?: string[] };
  categories?: { primaryCategory?: Category; additionalCategories?: Category[] };
  storefrontAddress?: PostalAddress;
  websiteUri?: string;
  regularHours?: { periods: TimePeriod[] };
  latlng?: { latitude: number; longitude: number };
  openInfo?: { status?: "OPEN" | "CLOSED_PERMANENTLY" | "CLOSED_TEMPORARILY" };
  profile?: { description?: string };
  metadata?: {
    hasVoiceOfMerchant?: boolean;
    hasPendingEdits?: boolean;
    hasGoogleUpdated?: boolean;
    duplicateLocation?: string;
    mapsUri?: string;
    newReviewUri?: string;
    placeId?: string;
    canModifyServiceList?: boolean;
  };
}
export interface Account {
  name: string;
  accountName?: string;
  type?: string;
  role?: string;
  verificationState?: string;
}
export interface GoogleLocation {
  name: string;
  location: Location;
  requestAdminRightsUri?: string;
}

export const READ_MASK = [
  "name",
  "title",
  "storeCode",
  "languageCode",
  "phoneNumbers",
  "categories",
  "storefrontAddress",
  "websiteUri",
  "regularHours",
  "latlng",
  "openInfo",
  "profile",
  "metadata",
].join(",");

export class GoogleApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details: unknown,
  ) {
    super(message);
  }
}

async function api<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: {
      authorization: `Bearer ${await getAccessToken()}`,
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : {};
  if (!res.ok) {
    const err = json.error ?? {};
    let msg = `${method} ${url.replace(/\?.*/, "")} → ${res.status} ${err.status ?? ""}: ${err.message ?? text}`;
    if (res.status === 429 || (res.status === 403 && /quota|has not been used|disabled/i.test(err.message ?? "")))
      msg +=
        "\n  Hint: the Business Profile APIs must be enabled in the Cloud project and API access must be" +
        " approved by Google (quota is 0 until then). See README.";
    throw new GoogleApiError(res.status, msg, err.details);
  }
  return json as T;
}

async function paginate<T>(url: string, key: string): Promise<T[]> {
  const out: T[] = [];
  let pageToken: string | undefined;
  do {
    const u = new URL(url);
    if (pageToken) u.searchParams.set("pageToken", pageToken);
    const page = await api<Record<string, unknown> & { nextPageToken?: string }>("GET", u.toString());
    out.push(...((page[key] as T[] | undefined) ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken);
  return out;
}

export const listAccounts = () => paginate<Account>(`${AM}/accounts?pageSize=20`, "accounts");

export const listLocations = (account: string) =>
  paginate<Location>(`${BI}/${account}/locations?pageSize=100&readMask=${READ_MASK}`, "locations");

export function createLocation(account: string, location: Location, opts: { validateOnly: boolean; requestId: string }) {
  const u = new URL(`${BI}/${account}/locations`);
  u.searchParams.set("requestId", opts.requestId);
  if (opts.validateOnly) u.searchParams.set("validateOnly", "true");
  return api<Location>("POST", u.toString(), location);
}

export function patchLocation(name: string, location: Location, updateMask: string[], validateOnly: boolean) {
  const u = new URL(`${BI}/${name}`);
  u.searchParams.set("updateMask", updateMask.join(","));
  if (validateOnly) u.searchParams.set("validateOnly", "true");
  return api<Location>("PATCH", u.toString(), location);
}

/** Finds listings that already exist on Google Maps (claimed or not) that match a location. */
export async function searchGoogleLocations(location: Location): Promise<GoogleLocation[]> {
  const { title, storefrontAddress, latlng, phoneNumbers } = location;
  const res = await api<{ googleLocations?: GoogleLocation[] }>("POST", `${BI}/googleLocations:search`, {
    location: { title, storefrontAddress, latlng, phoneNumbers },
    pageSize: 5,
  });
  return res.googleLocations ?? [];
}

export async function searchCategories(query: string, regionCode = "DE", languageCode = "de"): Promise<Category[]> {
  const u = new URL(`${BI}/categories`);
  u.search = new URLSearchParams({
    regionCode,
    languageCode,
    view: "BASIC",
    filter: `displayName=${query}`,
    pageSize: "100",
  }).toString();
  return paginate<Category>(u.toString(), "categories");
}

export async function getCategories(names: string[], regionCode = "DE", languageCode = "de"): Promise<Category[]> {
  if (names.length === 0) return [];
  const u = new URL(`${BI}/categories:batchGet`);
  for (const n of names) u.searchParams.append("names", n);
  u.searchParams.set("regionCode", regionCode);
  u.searchParams.set("languageCode", languageCode);
  u.searchParams.set("view", "BASIC");
  return (await api<{ categories?: Category[] }>("GET", u.toString())).categories ?? [];
}
