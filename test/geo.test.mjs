// Offline tests for the pure helpers. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toWgs84, ringsToGeometry, parseInfo, renderSvg, renderHtml } from '../skills/bg-cadastre/scripts/geo.mjs';

test('toWgs84 maps the EPSG:7801 false origin to the projection origin', () => {
  const [lon, lat] = toWgs84([500000, 4725824.3591]);
  assert.ok(Math.abs(lon - 25.5) < 1e-6, `lon ${lon}`);
  assert.ok(Math.abs(lat - 42.6678757) < 1e-6, `lat ${lat}`);
});

test('toWgs84 keeps 1 km of easting at roughly 1 km on the ground', () => {
  const [a] = toWgs84([500000, 4725824.3591]);
  const [b] = toWgs84([501000, 4725824.3591]);
  const metres = (b - a) * 111320 * Math.cos(42.668 * Math.PI / 180);
  assert.ok(Math.abs(metres - 1000) < 5, `${metres} m`);
});

const id = (p) => p;
const cw = [[0, 0], [0, 10], [10, 10], [10, 0], [0, 0]]; // Esri outer ring
const ccw = [[2, 2], [4, 2], [4, 4], [2, 4], [2, 2]]; // Esri hole

test('ringsToGeometry turns an Esri outer ring into a counter-clockwise Polygon', () => {
  const g = ringsToGeometry([cw], id);
  assert.equal(g.type, 'Polygon');
  assert.deepEqual(g.coordinates, [[...cw].reverse()]);
});

test('ringsToGeometry attaches holes to the preceding outer ring', () => {
  const g = ringsToGeometry([cw, ccw], id);
  assert.equal(g.type, 'Polygon');
  assert.equal(g.coordinates.length, 2);
});

test('ringsToGeometry makes a MultiPolygon from two outer rings', () => {
  const other = cw.map(([x, y]) => [x + 20, y]);
  const g = ringsToGeometry([cw, other], id);
  assert.equal(g.type, 'MultiPolygon');
  assert.equal(g.coordinates.length, 2);
});

// GetObjectInfo for the NDK parcel in Sofia (public property), as returned on 2026-12-10, re-wrapped in tags.
const INFO = `<div><b>Имот 68134.1001.858</b> област София (столица), община Столична, гр. София,
район Триадица, бул. &quot;България&quot; №1 <span>вид собств. Общинска публична, вид територия
Урбанизирана, НТП За друг обществен обект, комплекс, площ 158715 кв. м, квартал 369, парцел I,
Брой върхове: 101 бр.</span> Основна заповед Заповед за одобрение на КККР РД-18-108/13.12.2016 г.,
издадена от ИЗПЪЛНИТЕЛЕН ДИРЕКТОР НА АГКК <a>Добави в списък с обекти</a> Съседи 68134.1001.859,
68134.1001.860, 68134.1001.861</div>`;

test('parseInfo extracts the structured fields', () => {
  const p = parseInfo(INFO);
  assert.equal(p.ownership, 'Общинска публична');
  assert.equal(p.territory, 'Урбанизирана');
  assert.equal(p.use, 'За друг обществен обект, комплекс');
  assert.equal(p.area_m2, 158715);
  assert.deepEqual(p.neighbors, ['68134.1001.859', '68134.1001.860', '68134.1001.861']);
  assert.ok(!p.description.includes('Добави в списък'));
});

test('parseInfo decodes HTML entities', () => {
  assert.equal(parseInfo('<p>&#x418;&#x43C;&#x43E;&#x442; &amp; &#1057;</p>').description, 'Имот & С');
});

const fc = {
  type: 'FeatureCollection',
  features: [{
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: [[[23.1, 42.3], [23.1002, 42.3], [23.1002, 42.3002], [23.1, 42.3002], [23.1, 42.3]]] },
    properties: { id: '1.2.3', role: 'target', use: 'Нива', area_m2: 300, description: 'a <b> & "c"' },
  }],
};

test('renderSvg labels the target and escapes its description', () => {
  const svg = renderSvg(fc);
  assert.match(svg, /^<svg /);
  assert.ok(svg.includes('>1.2.3</text>'));
  assert.ok(svg.includes('300 м²'));
  assert.ok(svg.includes('a &lt;b&gt; &amp; &quot;c&quot;'));
});

test('renderHtml embeds the data without a closing script tag', () => {
  const html = renderHtml({ ...fc, features: [{ ...fc.features[0], properties: { ...fc.features[0].properties, description: '</script>' } }] });
  assert.equal(html.match(/<\/script>/g).length, 2); // leaflet include + inline script only
});

import { matchSettlements } from '../skills/bg-cadastre/scripts/geo.mjs';

const hit = (id, address) => ({ Number: id, ShortDescription: address });
const results = [
  hit('02172.100.1', 'област Кюстендил, община Бобошево, с. Бадино, м. РАШКОВО'),
  hit('02172.100.2', 'област Кюстендил, община Бобошево, с. Бадино, м. РАШКОВО'),
  hit('06375.501.9', 'област Плевен, община Кнежа, с. Бреница, ул. Ново село 4'),
  hit('52009.1.1', 'област Видин, община Ново село, с. Ново село, м. X'),
  hit('52030.2.2', 'област Стара Загора, община Стара Загора, с. Ново село, м. Y'),
];

test('matchSettlements matches the settlement name exactly, once per EKATTE', () => {
  const m = matchSettlements(results, 'Бадино');
  assert.deepEqual(m.map((p) => p.ekatte), ['02172']);
  assert.equal(m[0].name, 'област Кюстендил, община Бобошево, с. Бадино');
  assert.deepEqual(matchSettlements(results, 'с. бадино').map((p) => p.ekatte), ['02172']);
});

test('matchSettlements ignores fuzzy hits such as a street of the same name', () => {
  const m = matchSettlements(results, 'Ново село');
  assert.deepEqual(m.map((p) => p.ekatte), ['52009', '52030']);
});

test('matchSettlements narrows by the text after a comma', () => {
  assert.deepEqual(matchSettlements(results, 'Ново село, Видин').map((p) => p.ekatte), ['52009']);
  assert.deepEqual(matchSettlements(results, 'Ново село, Пловдив'), []);
});
