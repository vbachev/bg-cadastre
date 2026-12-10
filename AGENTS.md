# AGENTS.md

bg-cadastre is an agent skill for the Bulgarian cadastre (kais.cadastre.bg), published as a public
repo at `github.com/vbachev/bg-cadastre` so other people can install it.

## Layout

- `skills/bg-cadastre/` is **the skill**: the only thing that ships. The claude.ai zip is exactly
  this folder. Keep it self-contained: no imports from outside it, no dependencies, Node >= 20.
- `references/api.md` (inside the skill) is the record of the portal's undocumented interface.
  Update it whenever you learn something about the site.
- `test/` has offline tests for the pure helpers in `geo.mjs`. They never touch the network.
- `.claude-plugin/` makes the repo a single-plugin Claude Code marketplace.
- `tools/package.sh` builds `dist/bg-cadastre.zip`. `.github/workflows/release.yml` runs it on tags.
  Never add a top-level `bin/`: Claude Code puts a plugin's `bin/` on the user's PATH, and claude.ai
  rejects plugins that ship one.

## Working here

- `npm test` must pass. It does not cover `kais.mjs`, which only talks to the live site, so after
  touching it, run `search`, `info`, `map` and `ls` for real (examples are in the README). Do not
  run `download` without the user's OK.
- Be gentle with the site: one-off manual checks, never loops over many objects.
- Run it **directly** from this machine, not only from a sandbox. Sandbox proxies rewrite headers,
  and both bugs found so far were hidden that way (see `api.md`).
- Atomic conventional commits (`feat:`, `fix(kais):`, `docs:`, `ci:` ...).

## Releasing

Bump `version` in `.claude-plugin/plugin.json`, commit, then tag `vX.Y.Z` and push the tag. The
release workflow tests, packages and publishes the zip. Claude Code users update by version, so
an unbumped change does not reach them.

## Copies elsewhere

The skill was first written on claude.ai, and the account's copy syncs to
`~/.claude/skills/synced/.../bg-cadastre`. That copy is separate from this repo and overwritten on
every sync: never edit it. To update claude.ai, upload the release zip there.
