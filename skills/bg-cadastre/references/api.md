# kais.cadastre.bg public interface (observed 2026-12-10, portal v3.7.0, undocumented)

Session: GET /bg/Map/Index -> cookies + hidden input `__RequestVerificationToken`.
POSTs need header `X-CSRF-TOKEN` with that value. A missing token gives HTTP 400.

Header quirks (found 2026-12-10, both invisible behind sandbox proxies that strip headers):
- An empty `Cookie:` header gets HTTP 403 from the firewall. Send `Cookie` only once you have one.
- Fetch the token page without `X-Requested-With`: with it, /bg/OpenData returns a small fragment
  that has no token. AJAX endpoints still want the header.

| Request | Returns |
|---|---|
| GET /bg/Map/FastSearch?KeyWords=&LimitSearchExtent=false&LimitResultCount=true | HTML; stores the result in the session |
| POST /bg/Map/ReadFoundObjects (sort,page,pageSize,group,filter) | JSON {Data,Total}; Type 1 parcel, 2 building, 3 unit (SOS) |
| GET /bg/Map/GetObjectInfo?<result item fields> | HTML description, neighbours |
| POST /bg/Map/GetGeometry (result item fields) | JSON, esri rings in EPSG:7801 |
| POST /bg/OpenData/Read (target) | JSON folder listing (oblast/obshtina/settlement) |
| GET /bg/OpenData/Download?path= | ZIP of an ESRI shapefile set (.shp/.dbf/.shx/.prj/.cpg), UTF-8, BGS2005 (EPSG:7801); tested 2026-12-10 |

Identifiers: EKATTE.region.parcel[.building[.unit]], e.g. 68134.1001.858 (NDK parcel, Sofia), 68134.1001.858.1 (its building).
Free-text search is fuzzy across the country: filter results by EKATTE prefix. It is no gazetteer:
"с. Бадино" finds Бадино's parcels, but "Ново село" (many villages) returns a street in Бреница, and
a bare EKATTE code ("02172", "02172.100") returns nothing.
LimitResultCount=true caps a search at 200 results.
The map also uses ArcGIS REST at arcgis.cadastre.bg/arcgisnopki/rest/services/InternalKais/CmcrPublic/MapServer
(layer 1 parcels, 2 buildings, 3 units). A direct layer query from the portal page failed; do not rely on it.

## Spatial queries and more endpoints (observed 2026-12-19, map.min.js + live checks)

The portal's own calls are `requestOptional("<Action>","Map",{type,data})` in `/bundles/map.min.js`
and `/bundles/common.min.js`; jQuery encodes arrays as `urls[]=...`. A jQuery prefilter adds
`X-CSRF-TOKEN` to every same-origin POST. Service URLs are top-level `var`s in the Map/Index page
(`cadastreUrl`, `cadastreHistoryUrl`, `geoNamesUrl`, `administrativeUrl`, ...).

**Point / box -> objects: POST /bg/Map/SelectObjects** (verified). The server proxies the query to
ArcGIS, so it works where direct layer queries are blocked.

    urls[]=<MapServer url>  parameters[]={"layers":"show:<ids>"}  extent[]=xmin,ymin,xmax,ymax
    projection=EPSG:3857  kmlGeomDesc=  clearOldSelection=true

Returns `[{Format:"esrijson", SpatialReferenceCode:"102100", Objects:[{Number,Ekatte,Id,Type,Title,
ShortDescription,Hash}], Geometries:[{rings}]}]`; geometry is in Web Mercator, not 7801. It also
replaces the session's result list, so ReadFoundObjects / GetObjectInfo / GetGeometry work on it
afterwards exactly as after a search. For a point, use a box of a few metres around it.

| urls[] | layers | Gives |
|---|---|---|
| CmcrPublic | show:1 / show:1,2 | parcels / + buildings (Type 1/2). 200 m box -> 21 parcels |
| CmcrHistory | show:101 | historical parcel, Title "Исторически имот <id>(<date>)" |
| InformationAdministrativeMap | show:51 | землище: Number = EKATTE, ShortDescription = settlement. Reverse geocoding. GetGeometry on that item gives the землище polygon (used by `forest --near`) |
| GeographicalNames | show:301,302,303 | named places hit, but the summary has no name (needs identify) |

Other layers in metadata: CmcrPublic 3 units, 15 boundaries, 31 restriction zones, 99 Възбрани,
201 parcels by territory type; InformationAdministrativeMap 91-95 cadastre-map approval stages.

| Request | Status |
|---|---|
| GET /bg/Map/GetObjectDescription?<result item fields> | public; one line incl. **категория** and **стар номер**, e.g. "м. ЯГНИЛОТО, вид собств. Частна, ..., категория 3, НТП Нива, площ 600 кв. м, стар номер 064020" |
| GET /bg/Map/GetObjectLotInfo?<item> | 401, needs login. The page's ajax error handler then redirects to /bg/Authentication/Login: probe with fetch, not $.ajax |
| POST /bg/Map/LoadCadIdentifiers (multipart `file`, a .txt of identifiers) | bulk lookup into the session, then GET /bg/Map/SearchResult. Not tried |
| GET /bg/Map/SearchResult | HTML Kendo list bound to the session result |
| POST /bg/Map/GetObjectInfo (url, parameters, extent) | identify proxy for WMS/ArcGIS layers. Not tried |
| GET /bg/Map/GetObjectDocPreview?Id=, ZoomToCartObjects?key=, Map/ChangeCartObjects, ClearSelection, AddSelectedMap | cart/preview UI. Not tried |

Direct ArcGIS: `MapServer?f=json` (service metadata, maxRecordCount 2000, wkid 7801) is public, but
`MapServer/<layer>?f=json` gets **403 "Request Rejected"** from the firewall, even from a plain
machine. Layer queries are blocked; use SelectObjects.

### Forests and hunting: maps.iag.bg (Executive Forest Agency), verified 2026-12-19

The portal shows `IAG:dleso_full` from `https://maps.iag.bg/geoserver/wms` (var
`executiveForestAgencyUrl`). A public GeoServer, not behind the cadastre firewall: no session, no
token, plain curl works. Layers: `IAG:dleso_full` (2025), `dleso_full_2022`, `dleso_full_2023`,
`dleso_brief`, `lr_hunting_08_2024` (hunting areas), `test`.

Point query: WMS 1.1.1 GetFeatureInfo, `srs=EPSG:4326`, a small bbox around the point,
`width=height=101&x=y=50`, `info_format=application/json`, `feature_count=N`. Several layers may go
in one `query_layers=`. Returns GeoJSON with MultiPolygon geometry.

dleso_full gives **one feature per tree species** in a subcompartment, so expect several identical
headers. Useful fields: `key_id`, `DGS` (forestry unit), `OTD_PODOTDEL` (отдел/подотдел), `SOBST`
(ownership), `VIDGORA`, `TR_SP` (species), `PART` (tenths of the stand), `AGE`, `HEIGHT`,
`DIAMETER`, `HOARD` (m3, also per decare in HOARDH), `NADMVIS` (altitude), `SLOPE`, `SOIL`,
`FIRE`, `GRAZING`, `PURPOSE1..7` (nature park, Natura zone, high-conservation forest ...),
`FMP_YEAR` (management plan year). Vitosha 23.300,42.610 -> 1069/п, five species rows.
Bulk: **WFS is open** at `https://maps.iag.bg/geoserver/wfs` (2.0.0, paging, server cap 1,000,000).
`outputFormat=application/json` works although caps list only GML. Area query:
`bbox=<minlat>,<minlon>,<maxlat>,<maxlon>,urn:ogc:def:crs:EPSG::4326` (lat first) + `count=`/
`startIndex=`; `resultType=hits` counts without data. Totals (2026-12-19): dleso_full 6,109,214
(species rows), dleso_brief 1,436,334 (subcompartments), lr_hunting_08_2024 17,630. A ~1 km box on
Vitosha: 91 brief / 292 full, ~210 KB JSON, ~2 s. That is ~2.3 KB a feature, so a national
dleso_brief dump would be ~3 GB of JSON. Query by area instead of dumping.
Filters (`CQL_FILTER`, used by `forest`): `INTERSECTS(shape,SRID=4326;POINT(lon lat))` or a
POLYGON. **Without `SRID=4326;` it silently matches nothing.** CQL `BBOX(shape,minLon,minLat,
maxLon,maxLat,'EPSG:4326')` is lon first (lat first: 0 hits) and tests envelopes, so it counts more
than INTERSECTS (Vitosha beech 1000-1500 m: 4,175 vs 3,760). `TR_SP ILIKE '%бук%'` is
case-insensitive for Cyrillic. `NADMVIS` (altitude) is an int. `srsName=urn:ogc:def:crs:OGC:1.3:
CRS84` gives lon/lat output. `propertyName=` trims fields. The geometry column is `shape` in every
layer. Rows with no TR_SP are non-forested land in the forest fund (meadow, road, firebreak).
HOARD is m3 for the subcompartment (HOARDH per ha x DOCAREA ha). DOCAREA is float32 (2.29999995).
STAGE is the storey: I/II/III етаж, Надлесни (veteran trees), Други (presence only, all zeros).
PART is tenths **within a storey**. A species filter returns only matching rows; fetch the rest
with `key_id IN (...)`.
dleso_brief fields (Cyrillic names): РДГ, ДГС, Отдел, Подотдел, Площ_ха, Вид_подотдел, Месторастене,
Надм.височина, Наклон, Вид_гора, Зона_ДХ, Зона_ДП, Хабитат_N2000, Видове, Участие, Произход,
Възраст, Пълнота, Запас, Ползване, Идентификатор. The Natura columns are the only Natura data
reachable so far, and they cover forest only.
lr_hunting gives `lr` (e.g. "ЛР на ЛД \Чуковец\", at 18263.64.20) and the zone's shape_area in m2.

Natura 2000 (`naturaUrl`, natura2000.egov.bg/arcgis/sharing/servers/.../AGKKIntegration) returns
403 GWM_0003 to a direct request; it is a token-protected ArcGIS proxy. Untested through
SelectObjects.

Other hosts referenced by the page (not explored): kaiscad.cadastre.bg/api (`/data/Upload` turns
an uploaded file into features, `/services/wms`), EsriBg.Export.API, PublicPrinting ExportWebMap
GPServer (PDF print), GKF (topographic maps) and CoastCad services, orthophoto ImageServers
2019/2022/2025, osm.cadastre.bg tiles.
