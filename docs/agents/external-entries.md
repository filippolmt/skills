# External entries after the merge

`/add-external-skill` covers adding and updating an entry. This doc covers what
happens to the catalog afterwards, and the checks that report upstream drift.

## Projections

One catalog, `.claude-plugin/marketplace.json`, feeds every projection:

| Projection | Generator |
| --- | --- |
| README *Available skills* catalog and the bundle table under *Installing skills* (ADR-0012) | `node scripts/gen-readme.js` (`--check` compares both regions) |
| pi tree at `skills/` | `node scripts/gen-skills-tree.js` |
| bundle filter snippets | `node scripts/gen-pi.js` |
| Codex packages under `.agents/plugins/` | `node scripts/gen-codex.js` |

`scripts/distribution-meta.json` holds only the cross-harness facts the catalog
cannot express: runtime edges, adaptations, unsupported dispositions and
fallbacks, or a `fallbackFrom` path to a module that exports one. `node scripts/gen-skills-tree.js --verify-paths` fails on any distribution artifact with no Codex and
pi outcome. It builds the pi projection, overlays included, in a temporary
directory, and generates `docs/distribution-parity.md` from that inventory.
An artifact's key is `<entry>/<kind>:<path from the entry's root>`, such as
`bughunter/skill:skills/grill-me/SKILL.md`; a hook or MCP server adds a `#`
suffix naming the event or server. Each key needs both a `codex` and a `pi`
outcome. Edit the file by hand: `jq` expands its compact arrays, which turns a
one-key change into a whole-file diff.

## Regeneration

After a merge, CI's `regenerate` workflow regenerates the projections in its own
PR, which merges itself once its required checks pass (ADR-0011, ADR-0054). This keeps a `sha` bump
a one-line diff. A tree that fails `validate` turns the run red and leaves the PR
open, and the catalog stops advancing until someone fixes it.

It pushes with the **regeneration token** and **prunes** entries whose folder
upstream deleted or renamed; both terms are defined in `GLOSSARY.md`.

## Upstream drift reports

The `whole-sources` workflow keeps one issue open per report until an entry, an
exclusion or a moved curation baseline resolves every finding in it. Each report
has a local equivalent:

| Finding | Script | ADR |
| --- | --- | --- |
| A skill added upstream in a **whole** source (ADR-0014) | `node scripts/check-whole-sources.js` | 0024 |
| A skill added upstream in a **curated** source past its curation baseline | `node scripts/check-whole-sources.js --curated` | 0039 |
| An ADR-0014 exclusion that excludes nothing | `node scripts/check-whole-sources.js --exclusions` | 0014 |
| An upstream description that changed since review | `node scripts/check-upstream-descriptions.js` | 0029 |
| A branch pin whose repo now publishes tags | `node scripts/check-branch-pins.js` | 0026 |
