// Forest inventory and hunting areas from the Executive Forest Agency (ИАГ) GeoServer.
// Public WFS, no session. One request per query: no paging loops. See references/api.md.
const WFS = 'https://maps.iag.bg/geoserver/wfs';
export const FOREST_LAYER = 'IAG:dleso_full'; // one feature per tree species in a subcompartment
export const HUNTING_LAYER = 'IAG:lr_hunting_08_2024';

const num = (v, name) => {
  const n = Number(v);
  if (v === undefined || v === '' || !Number.isFinite(n)) throw new Error(`${name} must be a number, got "${v}"`);
  return n;
};
const quote = (s) => `'${String(s).replace(/'/g, "''")}'`;

// WKT for the area to search. Every coordinate is lon lat (WGS84).
export function pointWkt(lon, lat) {
  return `SRID=4326;POINT(${num(lon, 'lon')} ${num(lat, 'lat')})`;
}

export function bboxWkt(bbox) {
  const v = String(bbox).split(',').map((s) => num(s.trim(), 'bbox'));
  if (v.length !== 4) throw new Error('bbox is minLon,minLat,maxLon,maxLat');
  const [x0, y0, x1, y1] = v;
  if (x0 >= x1 || y0 >= y1) throw new Error('bbox is minLon,minLat,maxLon,maxLat (min before max)');
  // Bulgaria: lon ~22-29, lat ~41-44.5. A swapped box matches nothing, silently.
  if (x0 > 40 && y0 < 30) throw new Error('bbox looks like lat,lon; give lon first');
  return `SRID=4326;POLYGON((${x0} ${y0},${x1} ${y0},${x1} ${y1},${x0} ${y1},${x0} ${y0}))`;
}

// Geometry helpers for GeoJSON Polygon/MultiPolygon in lon/lat.
const outerRings = (g) => (g.type === 'Polygon' ? [g.coordinates[0]] : g.coordinates.map((p) => p[0]));

export function bboxOf(g) {
  const pts = outerRings(g).flat();
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

// Grow a bbox by km on every side.
export function expandBbox([x0, y0, x1, y1], km) {
  const dy = km / 111.13, dx = km / (111.32 * Math.cos(((y0 + y1) / 2) * Math.PI / 180));
  return [x0 - dx, y0 - dy, x1 + dx, y1 + dy].map((v) => +v.toFixed(6));
}

// Mean of the outer ring vertices (closing vertex skipped): good enough to place and rank.
export function centroid(g) {
  const pts = outerRings(g).flatMap((r) => r.slice(0, -1));
  return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
}

export function distanceKm([lon1, lat1], [lon2, lat2]) {
  const k = Math.cos(((lat1 + lat2) / 2) * Math.PI / 180);
  return Math.hypot((lon2 - lon1) * 111.32 * k, (lat2 - lat1) * 111.13);
}

const fmt = (p) => `${+p[0].toFixed(7)} ${+p[1].toFixed(7)}`;
export function geometryWkt(g) {
  const poly = (rings) => `(${rings.map((r) => `(${r.map(fmt).join(',')})`).join(',')})`;
  if (g.type === 'Polygon') return `SRID=4326;POLYGON${poly(g.coordinates)}`;
  if (g.type === 'MultiPolygon') return `SRID=4326;MULTIPOLYGON(${g.coordinates.map(poly).join(',')})`;
  throw new Error(`Unsupported geometry ${g.type}`);
}

// CQL for dleso_full. species matches part of the name, any case ("бук" finds "Източен бук").
export function forestFilter({ area, species, minAlt, maxAlt }) {
  const parts = [`INTERSECTS(shape,${area})`];
  if (species) parts.push(`TR_SP ILIKE ${quote(`%${species}%`)}`);
  if (minAlt !== undefined) parts.push(`NADMVIS >= ${num(minAlt, 'min-alt')}`);
  if (maxAlt !== undefined) parts.push(`NADMVIS <= ${num(maxAlt, 'max-alt')}`);
  return parts.join(' AND ');
}

export function wfsUrl(layer, cql, { count, hits = false, fields } = {}) {
  const q = new URLSearchParams({
    service: 'WFS', version: '2.0.0', request: 'GetFeature', typeNames: layer,
    outputFormat: 'application/json', srsName: 'urn:ogc:def:crs:OGC:1.3:CRS84', CQL_FILTER: cql,
  });
  if (hits) q.set('resultType', 'hits');
  if (count) q.set('count', String(count));
  if (fields) q.set('propertyName', fields.join(','));
  return `${WFS}?${q}`;
}

const blank = (v) => v === null || v === undefined || (typeof v === 'string' && !v.trim());
const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => !blank(v)));

// Shares (PART, tenths) add up to 10 within a storey, not across the stand. 'Други' rows only
// record that a species is present (share, age and height 0).
const STOREYS = ['I етаж', 'II етаж', 'III етаж', 'Надлесни', 'Други'];
const storeyRank = (s) => (STOREYS.includes(s) ? STOREYS.indexOf(s) : STOREYS.length - 1.5);

// Fold species rows back into one record per subcompartment (key_id). matches(p) marks the rows
// that satisfied a species filter when the full composition was fetched separately.
export function groupSubcompartments(features, matches) {
  const byKey = new Map();
  for (const f of features) {
    const p = f.properties;
    let s = byKey.get(p.key_id);
    if (!s) {
      s = {
        type: 'Feature',
        geometry: f.geometry,
        properties: clean({
          id: p.key_id, forestry: p.DGS, subcompartment: p.OTD_PODOTDEL, ownership: p.SOBST,
          forest_type: p.VIDGORA, stand: p.VIDPOD, origin_class: p.SKLAS, altitude_m: p.NADMVIS,
          slope_deg: p.SLOPE, exposure: p.FRONTAGE, relief: p.RELIEF, soil: p.SOIL, state: p.STATE,
          fire_class: p.FIRE, grazing: p.GRAZING, plan_year: p.FMP_YEAR,
          // DOCAREA arrives as a float32 (2.29999995231628).
          area_ha: typeof p.DOCAREA === 'number' ? Math.round(p.DOCAREA * 100) / 100 : undefined,
          purposes: [p.PURPOSE, p.PURPOSE1, p.PURPOSE2, p.PURPOSE3, p.PURPOSE4, p.PURPOSE5]
            .filter((v) => !blank(v)),
          species: [],
        }),
      };
      byKey.set(p.key_id, s);
    }
    // Non-forested land in the forest fund (meadow, road, firebreak) has a row with no species.
    if (!blank(p.TR_SP)) s.properties.species.push(clean({
      species: p.TR_SP, storey: p.STAGE, share_tenths: p.PART, age: p.AGE || undefined,
      height_m: p.HEIGHT || undefined, diameter_cm: p.DIAMETER || undefined, origin: p.ORIGIN,
      volume_m3: p.HOARD || undefined, matched: matches?.(p) || undefined,
    }));
  }
  for (const s of byKey.values()) {
    s.properties.species.sort((a, b) =>
      storeyRank(a.storey) - storeyRank(b.storey) || (b.share_tenths ?? 0) - (a.share_tenths ?? 0));
  }
  return [...byKey.values()];
}

async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(90_000) });
  const text = await res.text();
  if (!res.ok || text.startsWith('<')) {
    const msg = text.match(/ExceptionText>([^<]+)/)?.[1] ?? `HTTP ${res.status}`;
    throw new Error(`Forest WFS: ${msg.trim()}`);
  }
  return JSON.parse(text);
}

// area: WKT from pointWkt/bboxWkt/geometryWkt. Returns grouped subcompartments.
// A species filter returns only the matching rows. One more request then fetches the full
// composition of those subcompartments, so the answer shows what else grows there.
export const COMPOSITION_LIMIT = 60;

export function keysFilter(keys) {
  return `key_id IN (${keys.map(quote).join(',')})`;
}

export const speciesMatcher = (species) => {
  const needle = species.toLowerCase();
  return (p) => typeof p.TR_SP === 'string' && p.TR_SP.toLowerCase().includes(needle);
};

export async function queryForest({ area, species, minAlt, maxAlt, max = 200 }) {
  const cql = forestFilter({ area, species, minAlt, maxAlt });
  const d = await getJson(wfsUrl(FOREST_LAYER, cql, { count: max }));
  const out = { species_rows: d.numberMatched, truncated: d.numberMatched > d.features.length };
  const keys = [...new Set(d.features.map((f) => f.properties.key_id))];
  if (species && keys.length && keys.length <= COMPOSITION_LIMIT) {
    const all = await getJson(wfsUrl(FOREST_LAYER, keysFilter(keys), { count: keys.length * 40 }));
    out.features = groupSubcompartments(all.features, speciesMatcher(species));
    out.composition = 'full';
  } else {
    out.features = groupSubcompartments(d.features);
    if (species && keys.length) out.composition = `matching species only (over ${COMPOSITION_LIMIT} subcompartments)`;
  }
  return out;
}

export async function queryHunting(area) {
  const d = await getJson(wfsUrl(HUNTING_LAYER, `INTERSECTS(shape,${area})`, { count: 20, fields: ['lr', 'lovishte'] }));
  return [...new Set(d.features.map((f) => [f.properties.lr, f.properties.lovishte].filter(Boolean).join(', ')))];
}
