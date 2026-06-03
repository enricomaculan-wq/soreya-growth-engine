import { getDb, nowIso } from "../db";
import { asText } from "../text";

type Coordinates = { latitude: number; longitude: number };

function cacheKey(locality: string, country: string) {
  return `${asText(locality).toLowerCase()}|${asText(country).toLowerCase()}`;
}

function ensureGeocodeTable() {
  getDb().exec(`
    CREATE TABLE IF NOT EXISTS geocode_cache (
      cache_key TEXT PRIMARY KEY,
      locality TEXT NOT NULL,
      country TEXT NOT NULL,
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
}

function readCachedCoordinates(locality: string, country: string) {
  ensureGeocodeTable();
  const row = getDb()
    .prepare("SELECT latitude, longitude FROM geocode_cache WHERE cache_key = ?")
    .get(cacheKey(locality, country)) as { latitude: number; longitude: number } | undefined;
  if (!row) return null;
  return { latitude: row.latitude, longitude: row.longitude } satisfies Coordinates;
}

function writeCachedCoordinates(locality: string, country: string, coordinates: Coordinates) {
  ensureGeocodeTable();
  const now = nowIso();
  getDb()
    .prepare(
      `INSERT INTO geocode_cache (cache_key, locality, country, latitude, longitude, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(cache_key) DO UPDATE SET
         latitude = excluded.latitude,
         longitude = excluded.longitude,
         updated_at = excluded.updated_at`
    )
    .run(cacheKey(locality, country), locality, country, coordinates.latitude, coordinates.longitude, now);
}

export async function getLocalityCoordinates(locality: string, country: string, apiKey: string, timeoutMs = 8000) {
  const cached = readCachedCoordinates(locality, country);
  if (cached) return cached;
  if (!apiKey) return null;

  const address = encodeURIComponent(`${locality}, ${country}`);
  const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${address}&language=it&region=it&key=${encodeURIComponent(apiKey)}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) return null;
    const data = (await response.json()) as {
      status?: string;
      results?: Array<{ geometry?: { location?: { lat?: number; lng?: number } } }>;
    };
    if (data.status !== "OK") return null;
    const location = data.results?.[0]?.geometry?.location;
    if (typeof location?.lat !== "number" || typeof location?.lng !== "number") return null;
    const coordinates = { latitude: location.lat, longitude: location.lng };
    writeCachedCoordinates(locality, country, coordinates);
    return coordinates;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}
