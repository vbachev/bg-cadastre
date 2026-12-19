#!/usr/bin/env node
// Unofficial client for the public part of kais.cadastre.bg. Node >= 20, no dependencies.
import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { toWgs84, ringsToGeometry, parseInfo, renderSvg, renderHtml } from './geo.mjs';
import { pointWkt, bboxWkt, geometryWkt, queryForest, queryHunting } from './forest.mjs';

const BASE = 'https://kais.cadastre.bg';
const jar = new Map();
let token;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function req(path, { form, xhr = true } = {}) {
  await sleep(500); // be gentle with a public server
  const opts = {
    headers: xhr ? { 'X-Requested-With': 'XMLHttpRequest' } : {},
    signal: AbortSignal.timeout(60_000),
  };
  // An empty Cookie header gets HTTP 403 from the site's firewall.
  if (jar.size) opts.headers.Cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  if (form) {
    opts.method = 'POST';
    opts.headers['X-CSRF-TOKEN'] = token;
    opts.body = new URLSearchParams({ ...form, __RequestVerificationToken: token });
  }
  const res = await fetch(BASE + path, opts);
  for (const c of res.headers.getSetCookie()) {
    const pair = c.split(';')[0];
    const i = pair.indexOf('=');
    jar.set(pair.slice(0, i), pair.slice(i + 1));
  }
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${path}`);
  return res;
}

async function init(page) {
  // Load as a normal page: with X-Requested-With, /bg/OpenData returns a fragment without the token.
  const html = await (await req(page, { xhr: false })).text();
  const tag = html.match(/<input[^>]*name="__RequestVerificationToken"[^>]*>/)?.[0];
  token = tag?.match(/value="([^"]+)"/)?.[1];
  if (!token) throw new Error('No anti-forgery token; the site has probably changed');
}

// FastSearch stores the result in the server session; ReadFoundObjects reads it.
async function search(keywords, page = 1, pageSize = 20) {
  const q = new URLSearchParams({ KeyWords: keywords, LimitSearchExtent: 'false', LimitResultCount: 'true' });
  await (await req(`/bg/Map/FastSearch?${q}`)).text();
  return (await req('/bg/Map/ReadFoundObjects', {
    form: { sort: '', page, pageSize, group: '', filter: '' },
  })).json();
}

const asForm = (item) =>
  Object.fromEntries(Object.entries(item).filter(([, v]) => v !== null && typeof v !== 'object'));

const TYPES = { 1: 'parcel', 2: 'building', 3: 'unit' };

async function feature(id, role) {
  const { Data } = await search(id);
  const item = Data.find((d) => d.Number === id);
  if (!item) return null;
  const html = await (await req(`/bg/Map/GetObjectInfo?${new URLSearchParams(asForm(item))}`)).text();
  const geo = await (await req('/bg/Map/GetGeometry', { form: asForm(item) })).json();
  const g = geo.find((x) => x.Geometry?.rings);
  return {
    type: 'Feature',
    geometry: g ? ringsToGeometry(g.Geometry.rings, toWgs84) : null,
    properties: {
      id, role, type: TYPES[item.Type] ?? item.Type, address: item.ShortDescription,
      ...parseInfo(html), attributes: g?.Attributes,
    },
  };
}

// Buildings in a parcel (<parcel>.1, .2 ...) and units in a building. Stops after 2 misses.
async function children(id, max) {
  const out = [];
  for (let n = 1, miss = 0; miss < 2 && out.length < max; n++) {
    const f = await feature(`${id}.${n}`, 'child');
    if (f) { out.push(f); miss = 0; } else miss++;
  }
  return out;
}

const USAGE = `Usage:
  kais.mjs search <text|id> [--page 1] [--size 20]
  kais.mjs info <id>                      parcel x.y.z, building x.y.z.b, unit x.y.z.b.u
  kais.mjs map <id> [--out dir] [--no-neighbors] [--no-children] [--max 30]
  kais.mjs ls "<oblast>[/<obshtina>[/<settlement>]]"     open data listing ("" = root)
  kais.mjs download "<path from ls>.zip" [--out dir]
  kais.mjs forest <lon> <lat> | --bbox minLon,minLat,maxLon,maxLat | --parcel <id>
      [--species бук] [--min-alt 1000] [--max-alt 1500] [--max 200] [--out dir]`;

const { values: o, positionals: [cmd, arg, arg2] } = parseArgs({
  allowPositionals: true,
  options: {
    page: { type: 'string', default: '1' }, size: { type: 'string', default: '20' },
    out: { type: 'string' }, max: { type: 'string' }, // defaults differ per command
    'no-neighbors': { type: 'boolean' }, 'no-children': { type: 'boolean' },
    bbox: { type: 'string' }, parcel: { type: 'string' }, species: { type: 'string' },
    'min-alt': { type: 'string' }, 'max-alt': { type: 'string' },
  },
});
const print = (x) => console.log(JSON.stringify(x, null, 2));

const forestArea = cmd === 'forest' && [arg !== undefined, o.bbox, o.parcel].filter(Boolean).length === 1;
if (!(['search', 'info', 'map', 'ls', 'download'].includes(cmd) && arg !== undefined) && !forestArea) {
  console.error(USAGE);
  process.exit(1);
}

if (cmd === 'forest') {
  // The forest data lives on the forest agency's server: no cadastre session unless --parcel.
  let area, parcel;
  if (o.parcel) {
    await init('/bg/Map/Index');
    parcel = await feature(o.parcel, 'target');
    if (!parcel?.geometry) throw new Error(`Not found: ${o.parcel}`);
    area = geometryWkt(parcel.geometry);
  } else area = o.bbox ? bboxWkt(o.bbox) : pointWkt(arg, arg2);
  const max = Number(o.max ?? 200); // species rows, not subcompartments
  const r = await queryForest({ area, species: o.species, minAlt: o['min-alt'], maxAlt: o['max-alt'], max });
  const hunting = o.bbox ? undefined : await queryHunting(area);
  const fc = { type: 'FeatureCollection', features: r.features };
  const files = [];
  if (o.out) {
    await mkdir(o.out, { recursive: true });
    const name = join(o.out, `forest-${(o.parcel ?? o.bbox ?? `${arg},${arg2}`).replace(/[^\w.,-]/g, '_')}.geojson`);
    await writeFile(name, JSON.stringify(fc, null, 2));
    files.push(name);
    if (parcel) {
      const base = join(o.out, `forest-${o.parcel}`);
      const both = { type: 'FeatureCollection', features: [parcel, ...r.features.map((f) => ({ ...f, properties: { ...f.properties, role: 'neighbor', description: `${f.properties.subcompartment} ${f.properties.forestry}` } }))] };
      await writeFile(`${base}.html`, renderHtml(both));
      files.push(`${base}.html`);
    }
  }
  print({
    source: 'Изпълнителна агенция по горите (maps.iag.bg), горскостопански план',
    parcel: parcel && { id: o.parcel, use: parcel.properties.use, area_m2: parcel.properties.area_m2 },
    hunting,
    species_rows: r.species_rows,
    truncated: r.truncated || undefined,
    subcompartments: r.features.length,
    files: files.length ? files : undefined,
    forests: r.features.map((f) => f.properties),
  });
} else {
  await init(cmd === 'ls' || cmd === 'download' ? '/bg/OpenData' : '/bg/Map/Index');
}

if (cmd === 'search') {
  const r = await search(arg, o.page, o.size);
  print({ total: r.Total, results: r.Data.map((d) => ({ id: d.Number, type: TYPES[d.Type] ?? d.Type, address: d.ShortDescription })) });
} else if (cmd === 'info') {
  const f = await feature(arg, 'target');
  if (!f) throw new Error(`Not found: ${arg}`);
  print(f);
} else if (cmd === 'map') {
  const target = await feature(arg, 'target');
  if (!target) throw new Error(`Not found: ${arg}`);
  const features = [target];
  const max = Number(o.max ?? 30);
  if (!o['no-neighbors']) {
    for (const id of (target.properties.neighbors ?? []).slice(0, max)) {
      const f = await feature(id, 'neighbor');
      if (f) features.push(f);
    }
  }
  if (!o['no-children'] && arg.split('.').length < 5) features.push(...await children(arg, max));
  const fc = { type: 'FeatureCollection', features: features.filter((f) => f.geometry) };
  const out = o.out ?? '.';
  await mkdir(out, { recursive: true });
  const base = join(out, arg.replace(/[^\w.-]/g, '_'));
  await writeFile(`${base}.geojson`, JSON.stringify(fc, null, 2));
  await writeFile(`${base}.svg`, renderSvg(fc));
  await writeFile(`${base}.html`, renderHtml(fc));
  print({ files: ['geojson', 'svg', 'html'].map((e) => `${base}.${e}`), objects: fc.features.map((f) => `${f.properties.role}: ${f.properties.id}`) });
} else if (cmd === 'ls') {
  const list = await (await req('/bg/OpenData/Read', { form: { target: arg } })).json();
  for (const e of list) console.log(e.IsDirectory ? `${e.Path}/` : `${e.Path}\t${e.Size}`);
} else if (cmd === 'download') {
  const res = await req(`/bg/OpenData/Download?${new URLSearchParams({ path: arg })}`);
  const out = o.out ?? '.';
  const name = join(out, arg.split('/').slice(-2).join(' - ').replace(/[\\]/g, '_'));
  await mkdir(out, { recursive: true });
  await writeFile(name, Buffer.from(await res.arrayBuffer()), { flag: 'wx' });
  console.log(name);
}
