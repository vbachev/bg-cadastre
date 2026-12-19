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

// Fold species rows back into one record per subcompartment (key_id).
export function groupSubcompartments(features) {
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
          fire_class: p.FIRE, grazing: p.GRAZING, area_ha: p.DOCAREA, plan_year: p.FMP_YEAR,
          purposes: [p.PURPOSE, p.PURPOSE1, p.PURPOSE2, p.PURPOSE3, p.PURPOSE4, p.PURPOSE5]
            .filter((v) => !blank(v)),
          species: [],
        }),
      };
      byKey.set(p.key_id, s);
    }
    // Non-forested land in the forest fund (meadow, road, firebreak) has a row with no species.
    if (!blank(p.TR_SP)) s.properties.species.push(clean({
      species: p.TR_SP, share_tenths: p.PART, age: p.AGE, height_m: p.HEIGHT,
      diameter_cm: p.DIAMETER, origin: p.ORIGIN, volume_m3: p.HOARD || undefined,
    }));
  }
  for (const s of byKey.values()) s.properties.species.sort((a, b) => (b.share_tenths ?? 0) - (a.share_tenths ?? 0));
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
export async function queryForest({ area, species, minAlt, maxAlt, max = 200 }) {
  const cql = forestFilter({ area, species, minAlt, maxAlt });
  const d = await getJson(wfsUrl(FOREST_LAYER, cql, { count: max }));
  return {
    species_rows: d.numberMatched,
    truncated: d.numberMatched > d.features.length,
    features: groupSubcompartments(d.features),
  };
}

export async function queryHunting(area) {
  const d = await getJson(wfsUrl(HUNTING_LAYER, `INTERSECTS(shape,${area})`, { count: 20, fields: ['lr', 'lovishte'] }));
  return [...new Set(d.features.map((f) => [f.properties.lr, f.properties.lovishte].filter(Boolean).join(', ')))];
}
