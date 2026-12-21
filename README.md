# bg-cadastre

An agent skill for the Bulgarian cadastre, [КАИС](https://kais.cadastre.bg). Ask your AI assistant
about a cadastral identifier, an address or a village, and it looks the property up, draws a sketch
of it with its neighbours, and fetches the official open data.

> **На български:** Умение (skill) за Claude и други AI агенти, което търси в КАИС по идентификатор
> или адрес, показва площ, НТП, вид територия и съседи, чертае скица и карта върху сателитна снимка
> и изтегля отворените данни за населено място. Неофициално, не е свързано с АГКК.

Unofficial and unaffiliated with АГКК. It uses only the public part of the portal that needs no
login.

## What it can do

| Ask | What happens |
|---|---|
| "Какво е имот 68134.1001.858?" | Area, land use (НТП), territory type, ownership type, neighbours |
| "Покажи ми скица на НДК" | SVG sketch with neighbours, GeoJSON, and an HTML map over satellite imagery |
| "Намери имотите на пл. Александър Невски в София" | Free-text search across the country |
| "Какви отворени данни има за район Триадица?" | Lists the open-data ZIPs: parcels, buildings, units, ownership |
| "Има ли гора в имот 18263.64.20?" | Forest subcompartments over the parcel, their species, and the hunting area |
| "Къде на Витоша има бук между 1000 и 1500 м?" | Forest search by area, tree species and altitude |
| "Намери гори от акация над 1000 м близо до с. Бадино" | Forest search around a village's land, nearest first |

Identifiers follow `EKATTE.region.parcel[.building[.unit]]`, for example `68134.1001.858` (the parcel of the NDK in Sofia) and `68134.1001.858.1`
(the NDK building on it).

## Install

### claude.ai, the Claude desktop app and the mobile app

1. Download [`bg-cadastre.zip`](https://github.com/vbachev/bg-cadastre/releases/latest/download/bg-cadastre.zip)
   from the latest release. Use that file, not the release's "Source code (zip)", which is the whole
   repository and is rejected by claude.ai.
2. In claude.ai go to **Settings > Capabilities**, make sure **code execution** is on, and under
   **Skills** choose **Upload skill** and pick the zip.
3. In the same place, add `kais.cadastre.bg` to the domains code execution may reach, and
   `maps.iag.bg` for the forest data. Without them the sandbox cannot see the sites and the skill
   will tell you so. On a Team or Enterprise plan this may be an admin setting.

Skills follow your account, so once uploaded it works in the mobile app as well.

### Claude Code

```
/plugin marketplace add vbachev/bg-cadastre
/plugin install bg-cadastre@bg-cadastre
```

Or without the plugin system: copy `skills/bg-cadastre` into `~/.claude/skills/`.

### Other agents

The skill is a plain [Agent Skills](https://agentskills.io) folder: a `SKILL.md` plus scripts. Copy
`skills/bg-cadastre` into wherever your agent loads skills from. If it has no skill support, point
it at `skills/bg-cadastre/SKILL.md` and let it follow the instructions.

## Requirements

Node.js 20 or newer, with no dependencies to install. The agent runs the commands itself; you can also run
them by hand from `skills/bg-cadastre`:

```sh
node scripts/kais.mjs search "68134.1001.858"
node scripts/kais.mjs info 68134.1001.858.1
node scripts/kais.mjs map 68134.1001.858 --out ./out
node scripts/kais.mjs ls "област София (столица)/община Столична/гр. София (68134) - район Триадица"
node scripts/kais.mjs download "<path from ls>.zip" --out ./out
node scripts/kais.mjs forest --bbox 23.2,42.5,23.4,42.7 --species бук --min-alt 1000 --max-alt 1500
node scripts/kais.mjs forest --near "Бадино" --species акация --min-alt 1000
```

Behind an HTTP proxy, prefix commands with `NODE_USE_ENV_PROXY=1`.

## Please use it fairly

- The portal's terms of use (II.3) allow the data for **your own needs**: no commercial use, and
  no reselling or re-serving it.
- For a whole village or area, use the open-data ZIPs rather than thousands of lookups. The client
  already waits 0.5 s between requests.
- Ownership data can contain personal information. Do not use this to profile private individuals.
- Sketches and maps are informational. They are not an official скица.

## How it works

The portal has no public API. The client replays the requests its own web page makes, documented
in [`references/api.md`](skills/bg-cadastre/references/api.md). Coordinates arrive in BGS2005
(EPSG:7801) and are projected to WGS84 locally. Forest data comes from the public WFS of the
Executive Forest Agency (ИАГ, maps.iag.bg), the same layer the portal shows. If the site changes
and requests start failing, `api.md` is where to start.

## Development

```sh
npm test               # offline tests, no network
./tools/package.sh     # builds dist/bg-cadastre.zip for claude.ai
```

Pushing a `v*` tag runs the tests and publishes the zip as a GitHub release.

## License

[MIT](LICENSE)
