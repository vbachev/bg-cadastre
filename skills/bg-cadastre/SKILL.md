---
name: bg-cadastre
description: Query and map the Bulgarian cadastre (КАИС, kais.cadastre.bg) and the forest inventory of the Executive Forest Agency. Use for cadastral identifiers, parcels, fields, buildings, units, neighbours, boundaries, maps, open data, forests, tree species and hunting areas (кадастър, имот, нива, сграда, скица, идентификатор, гора, дървесен вид, ловно поле).
---

# Bulgarian cadastre

Unofficial client for the public, no-login part of kais.cadastre.bg. Reply in the user's language.

## Run

Needs Node >= 20. Run from this skill's directory:

    node scripts/kais.mjs search "68134.1001.858"
    node scripts/kais.mjs info 68134.1001.858.1
    node scripts/kais.mjs map 68134.1001.858 --out /path/to/output
    node scripts/kais.mjs ls "област София (столица)/община Столична/гр. София (68134) - район Триадица"
    node scripts/kais.mjs download "<path from ls>.zip" --out /path/to/output
    node scripts/kais.mjs forest 23.300 42.610
    node scripts/kais.mjs forest --parcel 18263.64.20
    node scripts/kais.mjs forest --bbox 23.2,42.5,23.4,42.7 --species бук --min-alt 1000 --max-alt 1500
    node scripts/kais.mjs forest --near "Бадино" --species акация --min-alt 1000
    node scripts/kais.mjs forest 23.086 42.179 --radius 5 --species акация

`map` writes GeoJSON (WGS84), an SVG sketch (show this one inline or send it) and an HTML
satellite map (for opening locally). It makes several requests per object, 0.5 s apart.

`forest` reads the forest management plans of the Executive Forest Agency (maps.iag.bg, a
separate public server; it uses the cadastre only for `--parcel` and `--near`). Coordinates are
WGS84, **longitude first**. It returns one record per forest subcompartment (отдел/подотдел) with
ownership, altitude, slope, protections (nature park, Natura zone ...) and its tree species; for a
point or parcel also the hunting area.

- Areas: a point; `--bbox`; `--parcel <id>`; `--near "<village>"` (the village's землище plus
  `--radius` km, default 2); or `<lon> <lat> --radius <km>`. The last two rank by `distance_km`.
- `--near` finds the village through the cadastre's fuzzy search and needs an exact name match. If
  it reports several, add the municipality (`"Ново село, община Видин"`); if it finds none (common
  names), use the village's coordinates with `--radius`.
- `--species` matches part of the name in any case (`бук` also finds `Източен бук`). The answer then
  shows the whole stand, with the matching rows marked `matched`.
- **Read species by storey (`storey`, етаж).** `share_tenths` adds up to 10 within a storey, not the
  stand: acacia 6/10 in "II етаж" is undergrowth under a pine canopy, and storey "Други" only
  records that a species is present. Say so when answering "where are X forests".
- `--max` (default 200) counts species rows: if `truncated` is true, narrow the area or the
  filters instead of raising it. `--out dir` writes GeoJSON, and an HTML map for `--parcel`/`--near`.

If `HTTPS_PROXY` is set (cloud sandboxes), prefix commands with `NODE_USE_ENV_PROXY=1`,
because Node's fetch ignores the proxy by default.

## If the shell cannot reach the site

A cloud sandbox may block the host. Say so: the user can add `kais.cadastre.bg` (and
`maps.iag.bg` for `forest`) to the allowed domains (claude.ai web, Settings > Capabilities, or
their admin), then start a new chat.
If a browser tool is available instead, open https://kais.cadastre.bg/bg/Map/Index and evaluate
`scripts/browser.js`, then `await kais.get('<id>')`. Do not use proxies or mirrors.

## Rules

- Terms of use (II.3): data is for the user's own needs, no commercial use or passing it on as a service.
- For a whole village or area use the open-data ZIPs, not a loop over thousands of requests.
- Forests: one query per area, no loops; the agency publishes no bulk download, and a national
  dump would be gigabytes from a small server. Name the source (ИАГ) when quoting forest data.
- Ownership files may contain personal data. Do not build profiles of private individuals.
- Downloading a file needs the user's OK.
- If requests start failing, the site has probably changed: see `references/api.md`.
- The sketch and map are informational, not an official скица.
