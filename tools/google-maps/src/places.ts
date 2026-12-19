// Public Google Maps lookup via the Places API (New). Needs only an API key
// (GOOGLE_MAPS_API_KEY), not Business Profile access – useful to see what
// customers find on Maps before the Business Profile API access is approved.

export interface Place {
  id: string;
  displayName?: { text: string };
  formattedAddress?: string;
  googleMapsUri?: string;
  businessStatus?: string;
  primaryTypeDisplayName?: { text: string };
  location?: { latitude: number; longitude: number };
}

const FIELDS = [
  "places.id",
  "places.displayName",
  "places.formattedAddress",
  "places.googleMapsUri",
  "places.businessStatus",
  "places.primaryTypeDisplayName",
  "places.location",
].join(",");

export const placesEnabled = () => Boolean(process.env.GOOGLE_MAPS_API_KEY);

export async function searchPlaces(
  textQuery: string,
  near?: { latitude: number; longitude: number },
): Promise<Place[]> {
  const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-goog-api-key": process.env.GOOGLE_MAPS_API_KEY!,
      "x-goog-fieldmask": FIELDS,
    },
    body: JSON.stringify({
      textQuery,
      languageCode: "de",
      regionCode: "DE",
      pageSize: 5,
      ...(near ? { locationBias: { circle: { center: near, radius: 2000 } } } : {}),
    }),
  });
  const body = (await res.json()) as { places?: Place[]; error?: { message?: string } };
  if (!res.ok) throw new Error(`Places API ${res.status}: ${body.error?.message ?? "request failed"}`);
  return body.places ?? [];
}

/** Distance in metres between two coordinates (haversine). */
export function distance(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLng = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}
