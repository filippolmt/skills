---
status: accepted
---

# Each source repo is whole or curated

An audit of the catalog against upstream turned up dozens of skills that exist
upstream and have no entry here. Almost all of them were already present at the
pinned `sha` when their siblings were added — `printing-press-amend`, `-import`
and `-reprint` were there when the printing-press series landed (#16) — so their
absence looked like a choice. Nothing recorded it. The next audit would have to rebuild the
reasoning skill by skill, and `/add-external-skill update` would undo it: its
update mode turns every new upstream folder into an entry, which on
`Jeffallan/claude-skills` means proposing sixty skills against a catalog that took
ten.

Some turned out to be oversights, and are added alongside this ADR:
`nextjs-on-cloudflare`, the only `cloudflare/skills` skill without an entry;
`wait-what`, the only `mattpocock/skills` productivity skill without one; and
`printing-press-reprint`, which `printing-press` (phase 3) and
`printing-press-polish` hand off to when a CLI already exists — without it
`printing-press-bundle` stopped at that hand-off.

The printing-press series had the opposite problem too. `printing-press-publish`,
`-amend` and `-import` are bound to `mvanhorn/printing-press-library`, a third
party's public library: publish forks it and opens a PR, amend opens patch PRs
against it (the repo is hardcoded), import pulls CLIs out of it.
`printing-press-retro` files findings against the Press itself, for its
maintainers. None of that serves CLIs built and kept locally, so `-publish` and
`-retro` leave the catalog and all four are exclusions. The bundle keeps what
creates and maintains a CLI locally: `printing-press`, `-polish`, `-score`,
`-output-review`, `-reprint`. The handoffs to the excluded skills become dead
suggestions — `printing-press` and `-polish` name them as optional next steps;
`-reprint` calls `-import` only when the CLI is not on disk. A separate
create/maintain bundle split was considered and dropped: `-reprint` hands back to
`/printing-press`, so a maintain bundle would contain the create one.

## Decision

Every external source repo (git-subdir or url entry, ADR-0033) is one of two
kinds, and the kind decides what happens to a skill upstream adds:

- **Whole source** — every skill the repo ships is catalogued. A new upstream
  skill gets an entry, unless it is a **catalog exclusion** listed below.
- **Curated source** — only skills picked by hand are catalogued. A new upstream
  skill is **reported, never added**; a human decides (reported by
  `check-whole-sources.js --curated`, ADR-0039).

A **catalog exclusion** is an upstream skill deliberately left without an entry,
with its reason. Update mode neither adds nor reports one.

Not every `SKILL.md` upstream is a skill of the repo. Copies of an already-found
skill mirrored for another harness (`.openclaw/`, `.cursor/`, `.claude/skills` next
to a canonical `skills/`, `cli/assets/`, `plugins/<name>/skills/` next to a
canonical `skills/`) and fixtures (`testdata/`, `tests/`, `benchmarks/`) are
ignored without being listed. `scripts/check-whole-sources.js` keeps a copy of
these rules as regexes; change both together. For a whole-plugin entry the unit
is the plugin, not the skills inside it.

The two tables below are maintained, not frozen: `/add-external-skill` classifies
a new source repo here when it adds one, and a skill declined later is appended to
the exclusions. For a curated source an exclusion is optional: moving its curation
baseline past a skill already records the decision
([ADR-0039](0039-report-curated-skills-past-a-curation-baseline.md)). An exclusion
that matches no skill at the pinned `sha` is removed: upstream deleted the skill,
and a stale row would silently exclude a later skill reusing its name.

### Source repos

| Repo | Kind | Notes |
| --- | --- | --- |
| `mattpocock/skills` | curated | Workflow routers and thin prompt macros are reviewed before admission ([ADR-0017](0017-curate-the-matt-pocock-source.md)) |
| `Leonxlnx/taste-skill` | curated | The production skill, `taste-skill`, and `taste-copywriting`; the `subskills/*` ship inside `taste-skill` |
| `Leonxlnx/imagegen-skills` | whole | The image-generation skills that moved out of `Leonxlnx/taste-skill` |
| `Nutlope/hallmark` | whole | single skill |
| `cloudflare/skills` | whole | |
| `mvanhorn/cli-printing-press` | whole | |
| `antonbabenko/terraform-skill` | whole | single skill |
| `mvanhorn/last30days-skill` | whole | single skill |
| `cloudflare/security-audit-skill` | whole | single skill |
| `pbakaus/impeccable` | whole | whole-plugin entry |
| `cathrynlavery/diagram-design` | whole | whole-plugin entry |
| `AgriciDaniel/claude-seo` | whole | whole-plugin entry; optional extensions retain upstream's separate activation |
| `Jeffallan/claude-skills` | curated | |
| `antfu/skills` | curated | |
| `mcollina/skills` | curated | |
| `wshobson/agents` | curated | whole-plugin entries, picked per plugin |
| `nextlevelbuilder/ui-ux-pro-max-skill` | curated | |
| `filippolmt/proximo` | curated | |
| `tt-a1i/archify` | curated | |
| `hashicorp/agent-skills` | curated | Only Terraform provider development; Terraform-usage and Packer skills not picked |
| `microsoft/playwright-cli` | whole | single skill |
| `elementalsouls/Claude-BugHunter` | whole | whole-plugin entry |
| `addyosmani/agent-skills` | whole | whole-plugin entry |
| `mario-montanari/italiano-scrittura-anti-ai` | whole | whole-plugin entry |
| `cli/cli` | curated | Only `gh`; `gh-skill` (manages skills through the `gh skill` command) not picked, and `.github/skills/` are the repo's own maintainer skills |
| `earthtojake/text-to-cad` | whole | Every skill needs upstream's `cad` CLI, installed with `uv tool install --force cad` |

### Catalog exclusions

| Repo | Skill | Reason |
| --- | --- | --- |
| `mattpocock/skills` | `ask-matt` | Routes across the author's whole suite, but this catalog installs skills individually |
| `mattpocock/skills` | `git-guardrails-claude-code` | Configures Claude Code only; it is not portable across the three harnesses this catalog serves |
| `mattpocock/skills` | `migrate-to-shoehorn` | Tied to one TypeScript test library |
| `mattpocock/skills` | `scaffold-exercises` | Tied to the author's course format |
| `mattpocock/skills` | `skills/in-progress/*` | Unreleased upstream: not listed in its `.claude-plugin/plugin.json` |
| `mattpocock/skills` | `wait-what` | Thin rephrasing prompt rather than a reusable workflow |
| `mvanhorn/cli-printing-press` | `printing-press-publish`, `printing-press-amend`, `printing-press-import` | Bound to the third-party public library `mvanhorn/printing-press-library` |
| `mvanhorn/cli-printing-press` | `printing-press-retro` | Files findings for the Press's maintainers |
| `mvanhorn/cli-printing-press` | `verify-printing-press` | For the Press's maintainers: builds the Press from its own repo and prints its golden test fixture |
| `tt-a1i/archify` | `archify-review` | For archify's maintainers: triages its issues and links its `REVIEWING.md` by relative path |
| `cloudflare/skills` | `programmable-flow-protection` | Writes Programmable Flow Protection programs, C compiled to eBPF that filters UDP packets for Magic Transit: a Cloudflare network product this catalog has no use for |
| `cloudflare/security-audit-skill` | `bench/audit-variants/*` | Benchmark variants of `security-audit` that upstream's `bench/` harness runs beside the skill; the skill itself is already an entry |
| `hashicorp/agent-skills` | `azure-verified-modules`, `refactor-module`, `terraform-policy`, `terraform-search-import`, `terraform-stacks`, `terraform-style-guide`, `terraform-test` | For writing Terraform configuration, not providers; `terraform-skill` already covers that ground |
| `hashicorp/agent-skills` | `packer/*/skills/*` | Packer image building, outside the provider-development pick |

## Considered options

- **An exclusion list alone.** Records today's choices, but says nothing about the
  next skill upstream adds; every curated repo would need its full remainder
  listed, and would go stale at the first upstream release.
- **An `excluded` field in `scripts/catalog-meta.json`.** Machine-readable, but it
  means teaching `gen-readme.js` a field that has nothing to do with the README,
  and the reasons read better as prose.
- **Record nothing.** Every audit rebuilds the reasoning, and update mode keeps
  proposing sixty skills.

## Consequences

- `/add-external-skill update` reads this ADR: on a whole source it adds new skills
  minus the exclusions, on a curated source it lists them for a human.
- An audit that finds an upstream skill with no entry has three possible outcomes:
  an exclusion here, a curated source, or an oversight to fix.
