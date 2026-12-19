// Offline tests for the forest query builders. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  pointWkt, bboxWkt, geometryWkt, forestFilter, wfsUrl, groupSubcompartments, FOREST_LAYER,
  bboxOf, expandBbox, centroid, distanceKm, keysFilter, speciesMatcher,
} from '../skills/bg-cadastre/scripts/forest.mjs';

test('pointWkt writes lon lat with an SRID (without it the server matches nothing)', () => {
  assert.equal(pointWkt('23.3', '42.61'), 'SRID=4326;POINT(23.3 42.61)');
});

test('pointWkt rejects missing or non-numeric coordinates', () => {
  assert.throws(() => pointWkt('23.3', undefined), /lat must be a number/);
  assert.throws(() => pointWkt('abc', '42'), /lon must be a number/);
});

test('bboxWkt closes the ring in lon lat order', () => {
  assert.equal(bboxWkt('23.2,42.5,23.4,42.7'),
    'SRID=4326;POLYGON((23.2 42.5,23.4 42.5,23.4 42.7,23.2 42.7,23.2 42.5))');
});

test('bboxWkt refuses a lat-first box, which would silently match nothing', () => {
  assert.throws(() => bboxWkt('42.5,23.2,42.7,23.4'), /lon first/);
  assert.throws(() => bboxWkt('23.4,42.5,23.2,42.7'), /min before max/);
  assert.throws(() => bboxWkt('23.2,42.5,23.4'), /minLon/);
});

test('geometryWkt handles Polygon and MultiPolygon', () => {
  const ring = [[23, 42], [23.1, 42], [23.1, 42.1], [23, 42]];
  assert.equal(geometryWkt({ type: 'Polygon', coordinates: [ring] }),
    'SRID=4326;POLYGON((23 42,23.1 42,23.1 42.1,23 42))');
  assert.match(geometryWkt({ type: 'MultiPolygon', coordinates: [[ring], [ring]] }),
    /^SRID=4326;MULTIPOLYGON\(\(\(23 42,.*\)\),\(\(23 42,.*\)\)\)$/);
});

test('forestFilter combines area, species and altitude', () => {
  assert.equal(
    forestFilter({ area: 'A', species: 'бук', minAlt: '1000', maxAlt: 1500 }),
    "INTERSECTS(shape,A) AND TR_SP ILIKE '%бук%' AND NADMVIS >= 1000 AND NADMVIS <= 1500",
  );
  assert.equal(forestFilter({ area: 'A' }), 'INTERSECTS(shape,A)');
});

test('forestFilter escapes quotes and rejects non-numeric altitude', () => {
  assert.match(forestFilter({ area: 'A', species: "x' OR '1'='1" }), /ILIKE '%x'' OR ''1''=''1%'/);
  assert.throws(() => forestFilter({ area: 'A', minAlt: '1000; DROP' }), /min-alt/);
});

test('wfsUrl asks for GeoJSON in lon lat order', () => {
  const u = new URL(wfsUrl(FOREST_LAYER, 'INTERSECTS(shape,A)', { count: 5 }));
  assert.equal(u.searchParams.get('outputFormat'), 'application/json');
  assert.equal(u.searchParams.get('srsName'), 'urn:ogc:def:crs:OGC:1.3:CRS84');
  assert.equal(u.searchParams.get('count'), '5');
  assert.equal(u.searchParams.get('typeNames'), 'IAG:dleso_full');
});

const row = (key, sp, part, extra = {}) => ({
  type: 'Feature', geometry: { type: 'MultiPolygon', coordinates: [] },
  properties: {
    key_id: key, DGS: 'София', OTD_PODOTDEL: '1069/п', SOBST: 'Държавна публична', NADMVIS: 1300,
    PURPOSE1: 'природен парк', PURPOSE2: null, EXPLAN1: ' ', TR_SP: sp, PART: part, AGE: 85, HOARD: 0, ...extra,
  },
});

test('groupSubcompartments folds species rows into one record, largest share first', () => {
  const g = groupSubcompartments([row('K1', 'Бук', 3), row('K1', 'Бял бор', 4), row('K2', 'Смърч', 10)]);
  assert.equal(g.length, 2);
  const p = g[0].properties;
  assert.equal(p.subcompartment, '1069/п');
  assert.equal(p.altitude_m, 1300);
  assert.deepEqual(p.purposes, ['природен парк']);
  assert.deepEqual(p.species.map((s) => s.species), ['Бял бор', 'Бук']);
  assert.equal(p.species[0].volume_m3, undefined, 'zero volume is dropped');
});

test('groupSubcompartments keeps non-forested land but gives it no species', () => {
  const [g] = groupSubcompartments([row('K3', null, 0, { VIDPOD: 'поляна' })]);
  assert.equal(g.properties.stand, 'поляна');
  assert.deepEqual(g.properties.species, []);
});

test('groupSubcompartments sorts by storey, then share, and marks filter matches', () => {
  const [g] = groupSubcompartments([
    row('K4', 'Акация', 0, { STAGE: 'Други', AGE: 0 }),
    row('K4', 'Акация', 6, { STAGE: 'II етаж' }),
    row('K4', 'Зимен дъб', 4, { STAGE: 'I етаж' }),
    row('K4', 'Бял бор', 6, { STAGE: 'I етаж' }),
  ], speciesMatcher('акация'));
  assert.deepEqual(g.properties.species.map((s) => `${s.storey}:${s.species}`),
    ['I етаж:Бял бор', 'I етаж:Зимен дъб', 'II етаж:Акация', 'Други:Акация']);
  assert.deepEqual(g.properties.species.map((s) => !!s.matched), [false, false, true, true]);
  assert.equal(g.properties.species[3].age, undefined, 'zero age is dropped');
});

test('groupSubcompartments rounds the float32 area', () => {
  const [g] = groupSubcompartments([row('K5', 'Бук', 10, { DOCAREA: 2.29999995231628 })]);
  assert.equal(g.properties.area_ha, 2.3);
});

test('keysFilter quotes every key', () => {
  assert.equal(keysFilter(['HH-1140-ж', "a'b"]), "key_id IN ('HH-1140-ж','a''b')");
});

const square = { type: 'Polygon', coordinates: [[[23, 42], [23.2, 42], [23.2, 42.2], [23, 42.2], [23, 42]]] };

test('bboxOf, centroid and expandBbox on a polygon', () => {
  assert.deepEqual(bboxOf(square), [23, 42, 23.2, 42.2]);
  const [lon, lat] = centroid(square);
  assert.ok(Math.abs(lon - 23.1) < 1e-9 && Math.abs(lat - 42.1) < 1e-9);
  const [x0, y0, x1, y1] = expandBbox([23, 42, 23.2, 42.2], 2);
  assert.ok(Math.abs((42 - y0) * 111.13 - 2) < 0.01, 'about 2 km south');
  assert.ok(Math.abs((x1 - 23.2) * 111.32 * Math.cos(42.1 * Math.PI / 180) - 2) < 0.01, 'about 2 km east');
});

test('distanceKm is about 111 km per degree of latitude', () => {
  assert.ok(Math.abs(distanceKm([23, 42], [23, 43]) - 111.13) < 0.01);
});
