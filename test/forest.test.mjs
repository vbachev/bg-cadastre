// Offline tests for the forest query builders. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  pointWkt, bboxWkt, geometryWkt, forestFilter, wfsUrl, groupSubcompartments, FOREST_LAYER,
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
