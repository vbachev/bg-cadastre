// Projection, GeoJSON and rendering helpers.
const rad = Math.PI / 180;

// Inverse Lambert Conformal Conic 2SP for EPSG:7801 (BGS2005 / CCS2005, GRS80; ~WGS84).
const a = 6378137, f = 1 / 298.257222101, e = Math.sqrt(f * (2 - f));
const lat0 = 42.6678756833333 * rad, lon0 = 25.5 * rad, lat1 = 42 * rad, lat2 = 43.3333333333333 * rad;
const x0 = 500000, y0 = 4725824.3591;
const m = (p) => Math.cos(p) / Math.sqrt(1 - (e * Math.sin(p)) ** 2);
const t = (p) => Math.tan(Math.PI / 4 - p / 2) / ((1 - e * Math.sin(p)) / (1 + e * Math.sin(p))) ** (e / 2);
const n = Math.log(m(lat1) / m(lat2)) / Math.log(t(lat1) / t(lat2));
const F = m(lat1) / (n * t(lat1) ** n);
const r0 = a * F * t(lat0) ** n;

export function toWgs84([x, y]) {
  const dx = x - x0, dy = r0 - (y - y0);
  const tt = (Math.hypot(dx, dy) / (a * F)) ** (1 / n);
  let lat = Math.PI / 2 - 2 * Math.atan(tt);
  for (let i = 0; i < 6; i++) {
    lat = Math.PI / 2 - 2 * Math.atan(tt * ((1 - e * Math.sin(lat)) / (1 + e * Math.sin(lat))) ** (e / 2));
  }
  const lon = Math.atan2(dx, dy) / n + lon0;
  return [+(lon / rad).toFixed(7), +(lat / rad).toFixed(7)];
}

const signedArea = (r) => r.reduce((s, [x, y], i) => {
  const [u, v] = r[(i + 1) % r.length];
  return s + x * v - u * y;
}, 0) / 2;

// Esri rings: outer = clockwise, holes = counter-clockwise. GeoJSON wants the opposite.
export function ringsToGeometry(rings, project) {
  const polys = [];
  for (const ring of rings) {
    const out = [...ring].reverse().map(project);
    if (signedArea(ring) < 0 || !polys.length) polys.push([out]);
    else polys.at(-1).push(out);
  }
  return polys.length === 1
    ? { type: 'Polygon', coordinates: polys[0] }
    : { type: 'MultiPolygon', coordinates: polys };
}

const decode = (s) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

export function parseInfo(html) {
  const text = decode(html.replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' '))
    .replace(/Добави в списък с обекти/g, '').replace(/\s+/g, ' ').trim();
  const pick = (re) => text.match(re)?.[1].trim();
  return {
    ownership: pick(/вид собств\. ([^,]+)/),
    territory: pick(/вид територия ([^,]+)/),
    use: pick(/НТП (.+?), площ/),
    area_m2: Number(pick(/площ(?: по документ)? ([\d.]+) кв\. м/)) || undefined,
    neighbors: pick(/Съседи ([\d., ]+)/)?.split(',').map((s) => s.trim()).filter(Boolean),
    description: text,
  };
}

// Settlements among search results. Search is fuzzy, so the name must match exactly; text after a
// comma ("Ново село, Видин") must also appear in the address. One entry per EKATTE.
export function matchSettlements(results, query) {
  const [name, ...hints] = query.split(',').map((x) => x.trim().toLowerCase());
  const want = name.replace(/^(с|гр)\.\s*/, '');
  const places = new Map();
  for (const d of results) {
    const ekatte = d.Number?.split('.')[0];
    const place = d.ShortDescription?.match(/^(.*?, (?:с|гр)\. ([^,]+))/);
    if (!ekatte || !place || place[2].trim().toLowerCase() !== want) continue;
    if (!hints.every((h) => place[1].toLowerCase().includes(h))) continue;
    if (!places.has(ekatte)) places.set(ekatte, { ekatte, name: place[1], item: d });
  }
  return [...places.values()];
}

const COLORS = { target: '#f2a93b', neighbor: '#a8d08d', child: '#c0504d' };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const polys = (g) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates);
const label = (p) => [p.id, p.use, p.area_m2 && `${p.area_m2} м²`].filter(Boolean);

export function renderSvg(fc) {
  // Frame on the target and its buildings; long neighbours (roads) get clipped.
  const focus = fc.features.filter((x) => x.properties.role !== 'neighbor');
  const pts = (focus.length ? focus : fc.features).flatMap((x) => polys(x.geometry).flat(2));
  const lons = pts.map((p) => p[0]), lats = pts.map((p) => p[1]);
  const cx = (Math.min(...lons) + Math.max(...lons)) / 2, cy = (Math.min(...lats) + Math.max(...lats)) / 2;
  const kx = 111320 * Math.cos(cy * rad), ky = 111132;
  const span = Math.max((Math.max(...lons) - Math.min(...lons)) * kx, (Math.max(...lats) - Math.min(...lats)) * ky, 10) * 2;
  const s = 1000 / span;
  const xy = ([lon, lat]) => [500 + (lon - cx) * kx * s, 500 - (lat - cy) * ky * s];
  const shapes = fc.features.map((x) => {
    const d = polys(x.geometry).flat().map((r) => 'M' + r.map((p) => xy(p).map((v) => v.toFixed(1)).join(' ')).join('L') + 'Z').join('');
    return `<path d="${d}" fill="${COLORS[x.properties.role]}" stroke="#222" stroke-width="1.5" fill-rule="evenodd"><title>${esc(x.properties.description)}</title></path>`;
  });
  const texts = fc.features.flatMap((x) => {
    const ring = polys(x.geometry)[0][0].slice(0, -1).map(xy);
    const mx = ring.reduce((v, p) => v + p[0], 0) / ring.length, my = ring.reduce((v, p) => v + p[1], 0) / ring.length;
    if (mx < 0 || mx > 1000 || my < 0 || my > 1000) return [];
    const lines = x.properties.role === 'target' ? label(x.properties) : [x.properties.id];
    return lines.map((l, i) => `<text x="${mx.toFixed(0)}" y="${(my + i * 20).toFixed(0)}">${esc(l)}</text>`);
  });
  const bar = [5, 10, 20, 50, 100, 200, 500, 1000].findLast((v) => v <= span / 4) ?? 5;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" width="1000" height="1000">
<rect width="1000" height="1000" fill="#fff"/>
${shapes.join('\n')}
<g font-family="sans-serif" font-size="17" text-anchor="middle" fill="#000">${texts.join('')}
<path d="M30 970h${(bar * s).toFixed(0)}" stroke="#000" stroke-width="5"/><text x="${(30 + bar * s / 2).toFixed(0)}" y="958">${bar} м</text><text x="970" y="40">С ↑</text></g>
</svg>
`;
}

// Interactive map over satellite imagery (open the file locally; needs internet).
export function renderHtml(fc) {
  const data = JSON.stringify(fc).replace(/</g, '\\u003c');
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Кадастър</title>
<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css">
<script src="https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js"></script>
<style>html,body,#m{height:100%;margin:0}</style><div id="m"></div>
<script>
const fc=${data}, colors=${JSON.stringify(COLORS)};
const map=L.map('m',{maxZoom:20});
L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',{maxZoom:20,maxNativeZoom:18,attribution:'Imagery © Esri'}).addTo(map);
const esc=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;');
const layer=L.geoJSON(fc,{style:f=>({color:colors[f.properties.role],weight:2,fillOpacity:.25}),
onEachFeature:(f,l)=>l.bindPopup(esc(f.properties.description))}).addTo(map);
map.fitBounds(layer.getBounds());
</script>
`;
}
