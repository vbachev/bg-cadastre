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
Free-text search is fuzzy across the country: filter results by EKATTE prefix.
LimitResultCount=true caps a search at 200 results.
The map also uses ArcGIS REST at arcgis.cadastre.bg/arcgisnopki/rest/services/InternalKais/CmcrPublic/MapServer
(layer 1 parcels, 2 buildings, 3 units). A direct layer query from the portal page failed; do not rely on it.
