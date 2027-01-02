# filippo-skills

A skill marketplace for Claude Code, pi and Codex. Claude installs referenced
upstream plugins, pi consumes the generated `skills/` package tree, and Codex
installs generated native plugins from this repository's marketplace.

## Choose your harness

- **Claude Code:** [register the catalog](#adding-this-marketplace-claude-code), then [install individual plugins or bundles](#installing-skills).
- **Codex CLI:** [register the native marketplace and install plugins](#codex).
- **pi:** [load one repository package and select skills with filters](#the-tree-how-pi-gets-these-skills).

## Structure

```
.claude-plugin/marketplace.json   # marketplace catalog — the source of truth
plugins/
  agent-report-guard/
    .claude-plugin/plugin.json     # plugin manifest
    hooks/hooks.json               # PreToolUse hook (auto-loaded)
  matt-pocock-bundle/              # a bundle: dependencies only, no artifacts
skills/                            # generated: vendored copies read by pi
  tdd/
    SKILL.md                       # upstream at the pinned sha, minus Claude-only frontmatter hooks
    LICENSE                        # the upstream's own
    SOURCE.md                      # repo, sha and licence it came from
.agents/plugins/
  marketplace.json                # generated Codex marketplace
  packages/tdd/                   # generated self-contained Codex plugin
overlays/                          # <skill>.patch, applied after the copy
```

## Adding this marketplace (Claude Code)

In Claude Code, register it once, then it shows up in `/plugin`:

```
/plugin marketplace add filippolmt/skills
```

(Any git remote works too, e.g. `/plugin marketplace add https://github.com/filippolmt/skills`.)

## Installing skills

In Claude Code, each skill is its own plugin **by default**; whole-plugin entries
and bundles install several artifacts together. Install only what you want:

```
/plugin install tdd@filippo-skills
/plugin install grill-me@filippo-skills
```

Review the plugin details, choose an installation scope, and confirm in the panel.
If activation is pending, run `/reload-plugins` or start a new session.
Then invoke them namespaced: `/tdd:tdd`, `/grill-me:grill-me`. Model-invoked
skills (e.g. `grilling`) are triggered by Claude automatically when relevant.

To refresh after upstream updates:

```
/plugin marketplace update filippo-skills
```

This interactive update refreshes the listing and updates installed plugins from
this marketplace. Start a new session or run `/reload-plugins` to load updated
content. To update just one plugin from your shell, use
`claude plugin update tdd@filippo-skills`.

Third-party marketplace auto-update is off by default. Enable it in `/plugin` →
**Marketplaces** → **filippo-skills** → **Enable auto-update** if wanted.
Renovate updates this repository's pins, not your installed copies. See
[Claude's plugin update guidance](https://code.claude.com/docs/en/discover-plugins#keep-plugins-updated).

### Codex

Requires Codex CLI `0.160.1` or newer. Register the Git marketplace, inspect
available plugins, then install only what you need:

```bash
codex plugin marketplace add filippolmt/skills
codex plugin list --marketplace filippo-skills --available --json
codex plugin add tdd@filippo-skills
```

**Invocation check:** in a Codex session, open `/skills` or type `$` and select
`tdd` from the installed plugin. If a bundle is also installed, select the intended
plugin's skill rather than guessing its identity.

Refresh the marketplace snapshot after updates:

```bash
codex plugin marketplace upgrade filippo-skills
```

Observed with Codex `0.160.1`: upgrade refreshes the configured Git snapshot and
reports any errors; installed plugins remain enabled. Start a new Codex session
before relying on refreshed content. For a clean reinstall, run
`codex plugin remove <name>@filippo-skills`, then add it again. Bundle and component
plugins can coexist under Codex namespacing; the integration test installs both
`tdd` and `matt-pocock-bundle` together.

The native marketplace contains every supported entry with its complete runtime
closure. Claude-only guards that have no Codex condition, and mods, which run
only inside Claude Code, are documented rather than exposed as installable
stubs; see
[`docs/distribution-parity.md`](docs/distribution-parity.md).

The tested target is local Codex CLI. ChatGPT desktop and Work are best effort:
cloud execution cannot run every packaged local executable, lifecycle hook, or
stdio MCP server.

### Harness-specific limitations

- `seo-toolkit` installs all 26 skills and 19 agents in Claude Code. Its shared
  Python runtime and orchestration are not adapted for Codex or pi, so neither
  receives an incomplete copy. In Claude, run `/seo setup` when Python tools are
  needed; optional extensions retain upstream's separate activation.
- `ui-ux-pro-max` currently requires Claude's plugin-root runtime. Use the Claude
  plugin or upstream's harness-specific installer rather than the generated
  Codex/pi distributions.
- Impeccable's asset-producer agent has an upstream Codex adaptation but no
  working pi conversion; use Claude or Codex for that workflow.

### When a skill leaves the catalog

A skill removed from the catalog stays installed wherever you had it, and
updating it then fails with `Plugin "<name>" not found`. The marketplace update
itself still succeeds. Uninstall the skill in each scope that has it — run the
command from the project for a `project` scope:

```
/plugin uninstall <name>@filippo-skills
```

This includes skills a bundle installed as dependencies: updating the bundle
does not remove a dependency it no longer lists.

With pi, the skill leaves the tree on the next regeneration; delete any stale
`skills` filter entry. With Codex, the marketplace entry disappears but an
installed cached copy remains until `codex plugin remove <name>@filippo-skills`.

### Bundles: a skill plus what it calls

Some skills do not work alone. Two things break them, and a **bundle** — a local
plugin carrying only `dependencies`, with no artifacts of its own — installs the
cure along with the skill.

**A fan-out skill loses its sub-agents' reports.** Skills that spawn sibling
sub-agents and then read what they report — `code-review`, `research`,
`codebase-design`, `improve-codebase-architecture`, `implement-spec`,
`printing-press`, `wayfinder`, `impeccable` — stall when those sub-agents are
spawned with a `name`: a named agent becomes a mailbox teammate that notifies
idle with a truncated report, so the parent waits, and then has to chase the
rest with `SendMessage`. The local `agent-report-guard` plugin drops the
name, so they report back on their own.

**A skill invokes sibling skills at runtime.** `grill-with-docs` calls `grilling`
and `domain-modeling`, for example; the Runtime dependencies column of
[`docs/distribution-parity.md`](docs/distribution-parity.md) lists every such
call. Install the skill by itself and those calls find nothing — no error, just
a skill quietly doing less than it says.

For the core Matt Pocock workflows, install the consolidated bundle; individual
skills remain available when you want a smaller setup:

```
/plugin install matt-pocock-bundle@filippo-skills
```

<!-- bundles:start -->
| Bundle | What it installs with it |
|---|---|
| `printing-press-bundle` | `printing-press`, `printing-press-polish`, `printing-press-score`, `printing-press-output-review`, `printing-press-reprint`, `agent-report-guard` |
| `matt-pocock-bundle` | `wayfinder`, `grill-with-docs`, `diagnosing-bugs`, `writing-for-agents`, `implement`, `implement-spec`, `improve-codebase-architecture`, `code-review`, `retro`, `grilling`, `domain-modeling`, `prototype`, `research`, `setup-matt-pocock-skills`, `tdd`, `codebase-design`, `agent-report-guard` |
<!-- bundles:end -->

That table is generated from each bundle's own `dependencies`
([ADR-0012](docs/adr/0012-the-bundle-table-lives-next-to-the-install.md)). A
bundle never appears under **Available skills** below, and a skill listed there
never says which bundle wraps it — so look here first.

For an individual fan-out skill outside a bundle, install the guard alongside it.
It is also what you want if you already have the skills and only need the fix:

```
/plugin install agent-report-guard@filippo-skills
```

### Bash commands under zsh need `zsh-wordsplit-guard`

When Claude Code's Bash tool runs zsh, parameter expansion is not word-split. So
`for x in $var` runs the body **once** over the whole string — no error, just a
wrong result from the second element on, which any check with a one-element
sample still passes. Command substitution does split, so `for f in $(cmd)` is
fine, and so is a glob or a path around the expansion (`for f in $D/*.log`). The
local `zsh-wordsplit-guard` plugin denies the bare expansion and names the fixes
(`${=var}`, `${(f)var}`, an array plus `"${a[@]}"`, a literal list). The same
non-split breaks a command kept in a variable: `DC="docker compose -f a.yml";
$DC build` fails with `command not found`, and is denied with a function, an
array or `${=DC}` as the fix
([ADR-0031](docs/adr/0031-the-wordsplit-guard-flags-a-stored-command.md)), and
so does an alternate word holding a space, `${p:+--pin v$p}`
([ADR-0056](docs/adr/0056-the-wordsplit-guard-flags-an-alternate-word-with-whitespace.md)):

```
/plugin install zsh-wordsplit-guard@filippo-skills
```

The same plugin catches more zsh traps: a word starting with `=`
(`echo =====`, `[ a == b ]`), a glob in a flag value (`--include=*.md`), a URL
query, an index in a kubectl output word (`jsonpath={.items[0].x}`,
[ADR-0055](docs/adr/0055-the-wordsplit-guard-quotes-an-index-in-a-kubectl-output-word.md))
or a path glob that matches nothing, parentheses in a `${var/pattern/…}`
pattern
([ADR-0022](docs/adr/0022-the-wordsplit-guard-also-flags-zsh-expansions.md)),
a `$name:` history modifier
([ADR-0032](docs/adr/0032-the-wordsplit-guard-flags-stored-arguments-and-history-modifiers.md)),
bash's `${!name}`
([ADR-0023](docs/adr/0023-the-wordsplit-guard-flags-indirect-expansion.md)) and
`${v@Q}` transformations
([ADR-0030](docs/adr/0030-the-wordsplit-guard-flags-parameter-transformations.md)),
an assignment to `path` or `status`
([ADR-0042](docs/adr/0042-the-wordsplit-guard-flags-a-special-parameter-clobber.md)),
and an `echo` whose output is piped, redirected or captured, where zsh reads
backslash escapes
([ADR-0052](docs/adr/0052-the-wordsplit-guard-rewrites-a-consumed-echo.md)).
Literal words and that `echo` are rewritten in place, and the call runs
([ADR-0025](docs/adr/0025-the-wordsplit-guard-rewrites-literal-words.md)); the
rest are denied with their zsh rewrite. The rules are stated at session start,
one line per family
([ADR-0044](docs/adr/0044-the-wordsplit-guard-states-its-rule-families-at-session-start.md)).

Nothing depends on it — install it if your Bash commands run under zsh.

## The tree: how pi gets these skills

`skills/` holds a vendored copy of each catalog skill at its pinned `sha`,
generated by `node scripts/gen-skills-tree.js`. Pi reads it as this repository's
package convention directory. Claude installs references from its catalog; Codex
uses the native marketplace above.

| | how it finds `skills/` | to install |
|---|---|---|
| pi | its package **convention directory**, `<root>/skills` | `pi install git:github.com/filippolmt/skills` |
| pi inside a checkout | explicitly load the root as a package | `pi -e .` from the repository root |

The root `skills/` is not a project discovery directory: entering this checkout
alone does not load it. `pi -e .` loads the package for that invocation without
saving an installation. See [pi's package documentation](https://github.com/earendil-works/pi/blob/v1.4.0/packages/coding-agent/docs/packages.md).

There is deliberately no `.agents/skills` symlink: exposing loose skills beside
installed plugins would give Codex duplicate identities.

**As a pi package** (tested with pi `1.0.4`):

```
pi install git:github.com/filippolmt/skills
pi update --extensions
```

The second command updates all installed packages; pi does not update an existing
package at startup. Deliberately install this one with **no** `@ref`: any ref makes
a pi source *pinned*, so even an explicit update never advances it. Use `pi list`
to inspect installed packages. In an active session, run `/reload` after updating.

**Invocation check:** with `tdd` enabled, run `/skill:tdd` in pi to load it explicitly.

Per project instead of globally, add it to that repo's `.pi/settings.json` — pi
installs a missing project package on startup once the project is trusted, but
still leaves later updates explicit:

```json
{ "packages": [{ "source": "git:github.com/filippolmt/skills" }] }
```

To schedule updates, have cron, launchd or your system scheduler run the same
`pi update --extensions` command. Use the absolute path reported by
`command -v pi`; the repository cannot safely opt a user's machine into
background network access.

Generated pi equivalents for the Claude bundles, including their complete
portable runtime closures, are in
[`docs/pi-package-filters.md`](docs/pi-package-filters.md).

**Selecting global skills from GitHub.** A string package entry enables every
skill. To keep the GitHub repository as the update source while making only
chosen skills available in every project, use a filtered package entry in
`~/.pi/agent/settings.json`:

```json
{
  "packages": [
    {
      "source": "git:github.com/filippolmt/skills",
      "autoload": false,
      "skills": [
        "+skills/tdd"
      ]
    }
  ]
}
```

`autoload: false` starts with no package resources; each `+skills/<name>` enables
one exact skill. Add further entries to that array as needed. Pi clones the
repository into its package cache, but the configured source remains GitHub;
`pi update --extensions` refreshes that cache. Run `/reload` after changing the
settings in an active session.

This makes `tdd` globally available for automatic model invocation. To
require it for every feature or bug fix, also add this to
`~/.pi/agent/APPEND_SYSTEM.md`:

```markdown
For every feature or bug fix, load and follow the globally available `tdd` skill before acting.
```

**Selecting skills in one repository only.** Create or edit `.pi/settings.json`
in that repository and list only the skills the project needs:

```json
{
  "packages": [
    {
      "source": "git:github.com/filippolmt/skills",
      "autoload": false,
      "skills": [
        "+skills/tdd",
        "+skills/react-expert"
      ]
    }
  ]
}
```

Start Pi from that repository and grant project trust when prompted. Pi installs
the missing project package on startup; `/reload` applies later settings changes.
A project entry with `autoload: false` also works alongside a global filtered
entry: global selections remain available and the project adds its own exact
selections. Use `pi config --local` for the project-scoped interactive picker.

Run `pi config` for the global interactive picker. Package filters also support
globs, `!` exclusions, and `+`/`-` exact-path overrides. For example, load
everything except a skill you do not use:

```json
{ "packages": [{ "source": "git:github.com/filippolmt/skills",
                 "skills": ["skills/*", "!skills/last30days"] }] }
```

**Scope.** Every catalogued portable skill and deterministic command/agent
conversion is generated into the tree. There is no allow-list to maintain: adding
an entry to the catalog
is what puts its skill in the tree, on the next regeneration. Note what that means
in practice: this repo **redistributes other people's code**, each copy carrying
that upstream's own licence and a `SOURCE.md`, and a repository with no licence is
refused outright.

### Overlays

A vendored copy is byte-identical to its upstream at the pinned `sha`, except
that a `SKILL.md` loses its Claude-only frontmatter `hooks:` block
([ADR-0038](docs/adr/0038-skill-frontmatter-hooks-stay-in-claude.md)). When a
skill needs a change to work under pi or Codex, that change lives in
`overlays/<skill>.patch` and is applied after the copy — editing the copy itself
is a fork, not an overlay. The conventions (patch naming, what the diff is
relative to) are in [`overlays/README.md`](overlays/README.md).

### How the tree stays current

Nobody regenerates the tree by hand. Once a catalog change lands on `main`, CI's
`regenerate` workflow opens a `chore: regenerate skills tree` PR, and that PR
**merges itself** when `validate` passes
([ADR-0011](docs/adr/0011-the-regeneration-pr-merges-itself.md)) — which is what
keeps a Renovate `sha` bump a one-line diff. So a tree that lags on a pull
request is normal, not a failure; a **red** `regenerate` run with its PR left
open is the signal that something needs a human, and the catalog stops advancing
until it gets one.

Editing `skills/` by hand is pointless — the next regeneration overwrites it.
Change the catalog entry, or add an overlay.

## Available skills

Snapshot of the catalog — the source of truth is
[`.claude-plugin/marketplace.json`](.claude-plugin/marketplace.json).

<!-- catalog:start -->
**Local:**
- `agent-report-guard` — Drops `name` from Agent tool calls so the subagent reports back on its own: a named agent becomes a mailbox teammate that notifies idle with a truncated report, leaving fan-out skills (code-review, research, printing-press) chasing the report with SendMessage. Opt out per call with `[mailbox]` in the description, or session-wide with ALLOW_NAMED_AGENTS=1.
- `zsh-wordsplit-guard` — Catches what zsh runs unlike bash: unsplit expansions (`for x in $var`, a stored `$DC build`, `${v:+a b}`), words zsh expands, bash keeps literal (`=word`, a glob in `--flag=*.md`, a URL query, a kubectl `[0]`, a path matching nothing, `$name:` modifiers, `(…)` in `${v/pattern/…}`), bash-only `${!name}` and `${v@Q}`, assigning `path`/`status`, and a piped `echo` reading `\n`. Literal words and that `echo` are rewritten, others denied. Split rules opt out with `[nosplit]` or ALLOW_ZSH_NOSPLIT=1.
- `subito-listing` — Prepares a Subito.it sale listing, or diagnoses and improves one already live: a price grounded in comparables researched on the web (sold vs asking, read with playwright-cli), a numbered photo shot list, and a title and description ready to paste within the platform limits.
- `subito-research` — Searches Subito.it for buyers: filters listings by criteria, judges each price against the market, checks scam signals, and prepares seller questions and an offer. Reads subito.it with playwright-cli.
- `settings-validator` — Validates and improves Claude Code managed, user, shared-project, or project-local settings: confirms the intended configuration, checks every key against the official docs and published JSON schema, applies best practice, and returns complete corrected JSON.
- `actions-failure-triage` — Triages failing GitHub Actions checks across pull requests: groups failed jobs by error signature, inspects one representative per cause with secrets masked, and reports the causes with their run links.
- `work-eta` — A band above the prompt, shown while a work runs (your prompt until the main turn and every subagent are done): a countdown to when it should end and the clock time — the 90th percentile of your past works of the same kind that ran longer than this one so far, once 20 are recorded; until then the elapsed time — plus active subagents and the slowest one.
- `orca-agent-view` — Opens Claude subagents from the Orca sidebar: Orca's own agent-view mod, installable from a marketplace where a managed policy rejects the --plugin-dir that Orca launches it with. Synced daily from stablyai/orca; inert outside an Orca pane.

### [mattpocock/skills](https://github.com/mattpocock/skills) — engineering & productivity

| Skill | What it does |
|---|---|
| `diagnosing-bugs` | Diagnosis loop for hard bugs and performance regressions. |
| `grill-with-docs` | A relentless interview to sharpen a plan or design, which also creates docs (ADR's and glossary) as we go. |
| `triage` | Move issues and external PRs through a state machine of triage roles — categorise, verify, grill if needed, and write agent-ready briefs. |
| `wayfinder` | Plan a huge chunk of work — more than one agent session can hold — as a shared map of decision tickets on your issue tracker, and resolve them one at a time until the way to the destination is clear. |
| `improve-codebase-architecture` | Scan a codebase for deepening opportunities, present them as a visual HTML report, then grill through whichever one you pick. |
| `setup-matt-pocock-skills` | Configure this repo for the engineering skills — set up its issue tracker, triage label vocabulary, and domain doc layout. |
| `tdd` | Test-driven development. |
| `to-tickets` | Break a plan, spec, or the current conversation into a set of tracer-bullet tickets, each declaring its blocking edges, published to the configured tracker — edges as text in one file per ticket locally, or native blocking links on a real tracker. |
| `to-spec` | Turn the current conversation into a spec and publish it to the project issue tracker — no interview, just synthesis of what you've already discussed. |
| `implement` | Implement a piece of work based on a spec or set of tickets. |
| `implement-spec` | Run a spec's whole ticket graph through parallel subagents on one integration branch, starting from the output of to-spec and to-tickets. |
| `pr` | Write a PR body that is fast to review: a visual summary, before/after evidence, and merge danger. |
| `prototype` | Build a throwaway prototype to answer a design question. |
| `research` | Investigate a question against high-trust primary sources and capture the findings as a Markdown file in the repo. |
| `domain-modeling` | Build and sharpen a project's domain model. |
| `codebase-design` | Shared vocabulary for designing deep modules. |
| `code-review` | Review the changes since a fixed point (commit, branch, tag, or merge-base) along two axes — Standards (does the code follow this repo's documented coding standards?) and Spec (does the code match what the originating issue/spec asked for?). |
| `retro` | Conduct a retrospective on a coding session. |
| `wizard` | Generate an interactive bash wizard that walks a human through steps only they can perform. Use when provisioning infrastructure, setting up credentials or CI secrets, walking an unfamiliar third-party dashboard, or running a one-off migration or cutover. |
| `grill-me` | A relentless interview to sharpen a plan or design. |
| `grilling` | Grill the user relentlessly about a plan, decision, or idea. |
| `handoff` | Compact the current conversation into a handoff document for another agent to pick up. |
| `teach` | Teach the user a new skill or concept, within this workspace. |
| `writing-for-agents` | Writing documents for agents. Use when creating or editing skills, or modifying AGENTS.md or CLAUDE.md. |
| `to-questionnaire` | Turn a decision you can't fully answer into a questionnaire for someone else to fill in. |
| `setup-pre-commit` | Set up Husky pre-commit hooks with lint-staged (Prettier), type checking, and tests in the current repo. |

### [Nutlope/hallmark](https://github.com/Nutlope/hallmark) — anti-AI-slop interface design

| Skill | What it does |
|---|---|
| `hallmark` | Design websites and new pages that look designed, not generated, with themes, design tokens, and automated anti-slop checks. |

### [Leonxlnx/taste-skill](https://github.com/Leonxlnx/taste-skill) — frontend design

| Skill | What it does |
|---|---|
| `taste-skill` | Anti-slop frontend skill that designs, builds and critiques distinctive websites, landing pages, product pages, portfolios and working web dashboards, with brief-specific art direction, plain copy and a local responsive browser check. |
| `taste-copywriting` | Write or edit website and interface copy in plain language — landing pages, portfolios, product descriptions, navigation, buttons, forms, errors and dashboards — independently of the design skill. |

### [Leonxlnx/imagegen-skills](https://github.com/Leonxlnx/imagegen-skills) — design image generation

| Skill | What it does |
|---|---|
| `brandkit` | Premium brand-kit image generation skill for creating high-end brand-guidelines boards, logo systems, identity decks, and visual-world presentations. |
| `image-to-code-skill` | Elite website image-to-code skill for Codex. |
| `imagegen-frontend-mobile` | Elite mobile app image-generation skill for creating premium, app-native screen concepts and flows. |
| `imagegen-frontend-web` | Elite frontend image-direction skill for generating premium, conversion-aware website design references. |

### [mvanhorn/cli-printing-press](https://github.com/mvanhorn/cli-printing-press) — CLI generation

| Skill | What it does |
|---|---|
| `printing-press` | Generate a ship-ready CLI for an API via a lean research → generate → build → shipcheck loop. |
| `printing-press-polish` | Polish a generated CLI to pass verification and become publish-ready: runs diagnostics (dogfood, verify, scorecard, go vet, gosec), auto-fixes issues, and reports the before/after delta. |
| `printing-press-score` | Score a generated CLI against the Steinberger bar, or compare two CLIs side-by-side. |
| `printing-press-output-review` | Internal sub-skill: agentic review of a printed CLI's sampled command output for plausibility issues rule-based checks can't catch. Invoked by printing-press and printing-press-polish; not for direct use. |
| `printing-press-reprint` | Regenerate an existing printed CLI from scratch under the current Printing Press, carrying prior research, novel features, and patches into the new run. |

### [wshobson/agents](https://github.com/wshobson/agents) — backend & platform engineering

| Plugin | What it bundles |
|---|---|
| `api-scaffolding` | REST and GraphQL API scaffolding: backend-architect, fastapi-pro, django-pro, and graphql-architect agents plus the fastapi-templates skill. |
| `shell-scripting` | Production-grade Bash scripting: bash-pro and posix-shell-pro agents plus the bash-defensive-patterns, bats-testing-patterns, and shellcheck-configuration skills. |
| `kubernetes-operations` | Kubernetes operations: kubernetes-architect agent plus the helm-chart-scaffolding, k8s-manifest-generator, k8s-security-policies, and gitops-workflow skills. |
| `developer-essentials` | Everyday engineering practice: monorepo-architect agent plus the auth-implementation-patterns, bazel-build-optimization, code-review-excellence, debugging-strategies, e2e-testing-patterns, error-handling-patterns, git-advanced-workflows, monorepo-management, nx-workspace-patterns, sql-optimization-patterns, and turborepo-caching skills. |
| `cicd-automation` | CI/CD pipelines: cloud-architect, deployment-engineer, devops-troubleshooter, kubernetes-architect, and terraform-specialist agents, the workflow-automate command, plus the deployment-pipeline-design, github-actions-templates, gitlab-ci-patterns, and secrets-management skills. |

### [antfu/skills](https://github.com/antfu/skills) — Vue/Nuxt ecosystem

| Skill | What it does |
|---|---|
| `nuxt` | Nuxt full-stack Vue framework with SSR, auto-imports, and file-based routing. |
| `antfu-upgrade-deps` | Upgrade a project's dependencies with taze, migrate code across major versions from their changelogs, dedupe the lockfile, verify tests, lint and typecheck, then open a PR. |
| `antfu-repo-security` | Audit, harden and triage the security of a GitHub repository or organization: Actions workflows, secrets and environments, rulesets, member permissions, token policies, npm Trusted Publishing, and suspicious CI runs. |
| `antfu-review` | Review single or batched GitHub PRs in isolated worktrees: close spam, approve first-time contributor CI, resolve conflicts, push fixes, normalize titles and label reviewed PRs, raising open questions to the user instead of commenting. |
| `antfu-dispatcher` | Turn the session into a dispatcher that delegates tasks to worker subagents in isolated worktrees, tracks branches and PRs on a persistent board, and heals CI failures, conflicts and review comments; started by hand only. |

### [mcollina/skills](https://github.com/mcollina/skills) — Node.js backend

| Skill | What it does |
|---|---|
| `fastify-best-practices` | Guides development of Fastify Node.js backend servers and REST APIs using TypeScript or JavaScript. |
| `npm-trusted-publishing` | Sets up npm trusted publishing (OIDC) so a GitHub Actions workflow publishes packages without an npm token, with provenance: the release workflow, a script that creates placeholder packages and registers the trusted publisher, fixes for OIDC publish errors, and native addons shipped as prebuilt per-platform packages. |

### [Jeffallan/claude-skills](https://github.com/Jeffallan/claude-skills) — language & framework specialists

| Skill | What it does |
|---|---|
| `react-expert` | Use when building React 18+ applications in .jsx or .tsx files, Next.js App Router projects, or create-react-app setups. |
| `wordpress-pro` | Develops custom WordPress themes and plugins, creates and registers Gutenberg blocks and block patterns, configures WooCommerce stores, implements WordPress REST API endpoints, applies security hardening, and optimizes performance through caching and query tuning. |
| `fastapi-expert` | Use when building high-performance async Python APIs with FastAPI and Pydantic V2. |
| `kubernetes-specialist` | Use when deploying or managing Kubernetes workloads. |
| `golang-pro` | Implements concurrent Go patterns using goroutines and channels, designs and builds microservices with gRPC or REST, optimizes Go application performance with pprof, and enforces idiomatic Go with generics, interfaces, and robust error handling. |
| `cli-developer` | Use when building CLI tools, implementing argument parsing, or adding interactive prompts. |
| `code-documenter` | Generates, formats, and validates technical documentation — including docstrings, OpenAPI/Swagger specs, JSDoc annotations, doc portals, and user guides. |
| `database-optimizer` | Optimizes database queries and improves performance across PostgreSQL and MySQL systems. |
| `playwright-expert` | Use when writing E2E tests with Playwright, setting up test infrastructure, or debugging flaky browser tests. |
| `sql-pro` | Optimizes SQL queries, designs database schemas, and troubleshoots performance issues. |
| `firebase-expert` | Builds, secures and reviews Firebase apps with the modular JS SDK, firebase-admin and Cloud Functions 2nd gen: Firestore data modeling and Security Rules, Authentication, App Check, Hosting deploys and cost control. |
| `flask-expert` | Builds, modernizes and audits Flask 3.x applications: application factories and blueprints, Flask-SQLAlchemy models and migrations, validated JSON APIs, auth, pytest fixtures and production deployment. |
| `nuxt-expert` | Builds, upgrades and reviews Nuxt 4 full-stack applications: SSR-safe data fetching, Nitro server routes, hybrid rendering with route rules, auth, deployment presets and tests. |
| `playwright-recording-processor` | Turn raw Playwright codegen recordings into maintainable E2E tests: trim them to a marker URL, classify them as happy-path or bug-repro, and inject assertions or diagnostic capture. |

### [nextlevelbuilder/ui-ux-pro-max-skill](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) — UI/UX design

| Skill | What it does |
|---|---|
| `ui-ux-pro-max` | UI/UX design intelligence for web, mobile, and desktop. |

### [antonbabenko/terraform-skill](https://github.com/antonbabenko/terraform-skill) — Terraform/OpenTofu IaC

| Skill | What it does |
|---|---|
| `terraform-skill` | Diagnose-first guidance for writing, reviewing, and debugging Terraform/OpenTofu modules, tests, CI, scans, and state ops — pinpoints the failure mode (identity churn, secrets, blast radius, CI drift, state corruption) with version-aware guards. |

### [hashicorp/agent-skills](https://github.com/hashicorp/agent-skills) — Terraform provider development

| Skill | What it does |
|---|---|
| `new-terraform-provider` | Scaffold a Terraform Plugin Framework provider workspace with a Go module and provider server main.go. |
| `provider-actions` | Implement Terraform provider actions with the Plugin Framework — imperative operations that run before or after create and update. |
| `provider-docs` | Create, update, and review Terraform provider documentation for the Registry using tfplugindocs templates and schema descriptions. |
| `provider-resources` | Implement Terraform provider resources and data sources with the Plugin Framework: CRUD, schema design, plan modifiers and validators, waiters, import, and acceptance test coverage. |
| `provider-test-patterns` | Terraform provider acceptance test patterns with terraform-plugin-testing: TestCase/TestStep, state and plan checks, cross-step comparisons, import testing, and sweepers. |
| `run-acceptance-tests` | Run Terraform provider acceptance tests (TestAcc*): required environment variables and diagnosing failing or suspiciously passing tests. |

### [cloudflare/skills](https://github.com/cloudflare/skills) — Cloudflare developer platform

| Skill | What it does |
|---|---|
| `agents-sdk` | Build, debug, or review AI agents on Cloudflare Workers with the Agents SDK (the agents package). |
| `cloudflare-email-service` | Send and receive transactional emails with Cloudflare Email Service (Email Sending + Email Routing). |
| `cloudflare-one-migrations` | Assess and plan migrations from existing VPN, SWG, or SASE platforms to Cloudflare One — policy mapping, parity gaps, and rollout. |
| `cloudflare-one` | Guides Cloudflare One Zero Trust and SASE work across Access, Gateway, WARP, Tunnel, WAN, DLP, CASB, device posture, and identity. |
| `cloudflare` | Discover and choose Cloudflare products for apps, APIs, AI agents, storage, networking, and security, then find the relevant skill or documentation; also triages Cloudflare error pages (52x, 1xxx, 403) between Cloudflare configuration and the origin. |
| `durable-objects` | Build, debug, or review Cloudflare Durable Objects code for persistent state and coordination. |
| `sandbox-migrate-to-next` | Migrate Cloudflare Sandbox apps from stable @cloudflare/sandbox to @cloudflare/sandbox@next (SDK 1.0 preview). Use sandbox-next for apps already on the preview. |
| `sandbox-next` | Build or maintain Cloudflare Sandbox apps on @cloudflare/sandbox@next (SDK 1.0 preview). Use sandbox-migrate-to-next when porting a stable app. |
| `sandbox-stable` | Build or maintain Cloudflare Sandbox apps on the stable @cloudflare/sandbox package. Use sandbox-next for preview apps and sandbox-migrate-to-next for stable-to-preview migrations. |
| `turnstile-spin` | Set up, repair, or migrate to Cloudflare Turnstile bot verification in an existing frontend and backend, including server-side Siteverify. |
| `web-perf` | Audit, diagnose, or optimize page load and interaction performance via Chrome DevTools MCP — Core Web Vitals and Lighthouse performance scores. |
| `workers-best-practices` | Review and author Cloudflare Workers code against production best practices and common anti-patterns. |
| `wrangler` | Run or troubleshoot Wrangler CLI commands in existing projects with a Wrangler configuration file — local development, Previews, deployment, and resource management; new projects use the cf CLI, and existing ones are advised to migrate to it. |
| `nextjs-on-cloudflare` | Build, migrate, and deploy Next.js apps on Cloudflare Workers with vinext. |
| `basin` | Build and troubleshoot Cloudflare Basin analytics workflows with Basin Pipelines, Basin Catalog, and Basin SQL. |
| `cf-cli` | Cloudflare's official cf CLI (1.0, generally available), the default for new and existing Cloudflare projects: the public Cloudflare API, Workers projects, and migrating Wrangler projects with cf migrate. |
| `gateway-workers` | Build, debug, or review Cloudflare Workers invoked by the Forward action in Gateway HTTP policies, including the GatewayMiddleware entrypoint, Gateway types, context, and continuation. |
| `k2` | Build and troubleshoot Cloudflare K2 or K2 Streams durable logs. |
| `workers-profiling` | Profile or debug CPU usage and memory allocation in deployed Cloudflare Workers and Durable Objects. |
| `frameworks-on-cloudflare` | Build, migrate, and deploy web-framework applications (Astro, SvelteKit, React Router, TanStack Start, Nuxt, Hono, SPAs) on Cloudflare Workers. |
| `workers-development` | Run, inspect, and debug Cloudflare Workers locally with Local Explorer, and route production debugging to Workers observability. |
| `cloudflare-app-bootstrap` | Get a Cloudflare Workers app to a working local request by connecting its bindings, secrets, and initial data, then verifying real application behavior. |
| `artifacts` | Build, debug, or review code that uses Cloudflare Artifacts, Git-compatible versioned storage, from Workers, the REST API, or Git clients. |
| `flagship` | Build, debug, or review code that uses Cloudflare Flagship feature flags from Workers, OpenFeature SDKs, the evaluation API, or Wrangler. |

### [pbakaus/impeccable](https://github.com/pbakaus/impeccable) — frontend design fluency

| Plugin | What it bundles |
|---|---|
| `impeccable` | Design fluency for frontend development. 1 skill with 24 commands (/impeccable polish, /impeccable audit, /impeccable critique, etc.) and curated anti-pattern detection. |

### [mvanhorn/last30days-skill](https://github.com/mvanhorn/last30days-skill) — multi-source trend research

| Skill | What it does |
|---|---|
| `last30days` | Research what people actually say about any topic in the last 30 days. Pulls posts and engagement from Reddit, X, YouTube, TikTok, Hacker News, Polymarket, GitHub, and the web. Includes a doctor health check to diagnose broken or missing sources. |

### [filippolmt/proximo](https://github.com/filippolmt/proximo) — local HTTPS for Docker containers

| Skill | What it does |
|---|---|
| `proximo` | Makes local Docker containers reachable at https://<name>.test with trusted HTTPS and local DNS, and shares a route with colleagues over the team's mesh. Use when bringing up a project's containers, exposing a container or giving a service a local hostname through proximo.* labels, or calling and testing a containerized service, and when diagnosing a broken one: a .test host that does not resolve or answer, a 502/503, an untrusted local certificate, a page that loads and then breaks, a request whose container output you need, a queue or worker that is not progressing, a container that cannot reach a VPN or tunnelled address the host reaches, or a shared link that fails. |

### [tt-a1i/archify](https://github.com/tt-a1i/archify) — architecture & workflow diagrams

| Skill | What it does |
|---|---|
| `archify` | Create validated architecture, workflow, sequence, data-flow, state, ERD, class, tree, timeline, and waterfall diagrams as explorable standalone HTML with image/SVG/WebM export and guided video, one-page explainers made on request, and a source-backed Code Analysis of a repository's architecture health. |

### [cathrynlavery/diagram-design](https://github.com/cathrynlavery/diagram-design) — editorial diagram system

| Plugin | What it bundles |
|---|---|
| `diagram-design` | An opinionated editorial diagram system, drawn to one house style and branded from your own tokens: architecture, flowchart, sequence, state, ER, timeline, swimlane, quadrant, radar, Gantt, heatmap, waterfall, Sankey, fishbone, Wardley map, kanban, journey and blueprint diagrams as self-contained HTML/SVG/PNG. Bundles the diagram-design skill plus the doctor, export-diagram, import-drawio, import-excalidraw, import-mermaid, import-plantuml and profile commands — redraw .drawio, Excalidraw, Mermaid or PlantUML sources at a chosen size and detail, onboard brand tokens from a website, add semantic patterns, callouts, accessible motion or sketchy styling. |

### [cloudflare/security-audit-skill](https://github.com/cloudflare/security-audit-skill) — security audit & vulnerability review

| Skill | What it does |
|---|---|
| `security-audit` | Security guidance and vulnerability review for codebases, APIs, services, CLI tools, libraries, and daemons, from the review of one change (a diff, branch, merge request, or pull request, in a session or in CI) to a full audit or pen test on explicit request. |

### [AgriciDaniel/claude-seo](https://github.com/AgriciDaniel/claude-seo) — SEO analysis & AI search readiness

| Plugin | What it bundles |
|---|---|
| `seo-toolkit` | Comprehensive SEO analysis: skills and agents covering technical SEO, content, schema, sitemaps, backlinks, local and international SEO, ecommerce, Google APIs, AI search, and agent readiness. |

### [microsoft/playwright-cli](https://github.com/microsoft/playwright-cli) — browser automation

| Skill | What it does |
|---|---|
| `playwright-cli` | Automate browser interactions, test web pages and work with Playwright tests through the playwright-cli command. |

### [elementalsouls/Claude-BugHunter](https://github.com/elementalsouls/Claude-BugHunter) — bug bounty & authorized red-team

| Plugin | What it bundles |
|---|---|
| `bughunter` | Bug-bounty and authorized external red-team toolkit: vulnerability-class and framework hunting skills, enterprise identity and infrastructure assessment, recon/OSINT, triage, validation and report writing, plus slash commands that drive the engagement workflow. |

### [addyosmani/agent-skills](https://github.com/addyosmani/agent-skills) — software lifecycle, spec to ship; overlaps mattpocock/skills, enable one set per project

| Plugin | What it bundles |
|---|---|
| `agent-skills` | Senior-engineer workflows for the whole development lifecycle, from spec to ship: skills for idea refinement and interviewing, spec-, constraint-, source- and doubt-driven development, planning, incremental implementation, API and frontend design, TDD and browser testing, debugging, code review and simplification, security, performance, accessibility, observability, context engineering, documentation and ADRs, deprecation and migration, git workflow, CI/CD and launch, plus a skill router; slash commands for each lifecycle step and for accessibility, web-performance and constraint checks; and code-reviewer, security-auditor, test-engineer, accessibility and web-performance auditor agents. |

### [mario-montanari/italiano-scrittura-anti-ai](https://github.com/mario-montanari/italiano-scrittura-anti-ai) — Italian writing without AI tics

| Plugin | What it bundles |
|---|---|
| `italiano-scrittura-anti-ai` | Writes and revises Italian text to the standard norm without the tics of AI-generated prose, translates English into Italian without calques, measures an author's voice on a corpus, and defends a human text flagged by an AI detector. Bundles the italiano-scrittura-anti-ai skill plus the calibra-voce, difendi and traduci commands. |

### [cli/cli](https://github.com/cli/cli) — GitHub CLI

| Skill | What it does |
|---|---|
| `gh` | Patterns for invoking the GitHub CLI (gh) from agents: issues and PRs, structured output, pagination, search, the gh api fallback, attachments, discussions, sub-issues and blocked-by links, remote file reads, PR event streaming, and worktrees. |

### [earthtojake/text-to-cad](https://github.com/earthtojake/text-to-cad) — CAD, PCB and fabrication

| Skill | What it does |
|---|---|
| `cad` | Designs and edits 3D CAD (parametric parts, assemblies, mechanisms and 2D cut profiles) as build123d Python shown live in the text-to-cad viewer, with export, conversion and manufacturability checks. |
| `engineering-drawing` | Makes a PDF engineering drawing of a part, projected from its 3D geometry, with dimensioned orthographic views, hole callouts, notes and a title block. |
| `fea` | Checks whether a part or an assembly of bonded parts is strong enough under static loads with a linear stress study (FEA), reporting peak stress, safety factor and deflection. |
| `implicits` | Designs implicit (signed-distance field) models and shows them live in the text-to-cad viewer, with sliders for their parameters. |
| `pcb` | Designs, edits and reviews KiCad circuit boards and schematics: parts and nets, placement and routing, ERC and DRC, pre-order review and fabrication outputs. |
| `print3d` | Slices an .stl, .3mf or .obj into G-code with OrcaSlicer and, for a Bambu Lab printer, hands it to Bambu's own app. |
| `render` | Renders photoreal images and videos of a text-to-cad model, a STEP or an xbf with Blender: hero shots, turntables and films of a model's motion. |
| `robot-simulation` | Writes and reviews robot and world descriptions (URDF, SRDF, MJCF) for ROS, MoveIt and MuJoCo, generated from a CAD model's joints or written by hand; it runs no simulation itself. |
| `sendcutsend` | Checks DXF and STEP files against SendCutSend.com's ordering guide, catalog and specs before an order. |
<!-- catalog:end -->

## External skills (auto-updated by Renovate)

For Claude, third-party entries (e.g. `mattpocock/skills`) reference their
upstream folder via `git-subdir`, or the whole upstream repo via `url` when the
plugin is that repo; Claude installs from that reference rather than
from a copy in this repository. The post-merge regeneration then vendors each
portable artifact into `skills/` for pi and into self-contained native packages
under `.agents/plugins/` for Codex.

Most entries point at one skill folder and become one independently installable
Claude plugin. Whole-plugin entries instead point at an upstream plugin root so
its commands, agents, hooks, and further skills stay together. An entry can also
project several discovered artifacts into pi and Codex. Renovate updates the
pinned commit when upstream moves; eligible updates merge automatically.

Check whether catalog pins are current (separately from package validity):

```bash
node scripts/check-upstream-versions.js
node scripts/check-upstream-versions.js hashicorp/agent-skills v1.0.0
```

The optional repo/tag scopes the read-only audit and preflights absent paths and
possible relocations before a downgrade decision. Exit 1 means updates or tag
candidates need review; exit 2 means the audit could not complete. Set
`GITHUB_TOKEN`, or log in with `gh`, for authenticated API limits. This checks catalog pins, not installed
copies, and does not replace Renovate.

The fastest way to add one is the `/add-external-skill` skill, which automates
every step below. Point it at a skill folder to add one skill, or at a repo /
parent folder to batch-add every `SKILL.md` under it:

```
/add-external-skill <owner/repo> [path/to/skill-folder] [name]
```

To do it by hand instead:

1. Get the SHA to pin. `HEAD` resolves the repo's default branch, so `main` vs
   `master` is never a guess; for a tag pin, put the tag name in the URL instead:

   ```bash
   curl -fsSL https://api.github.com/repos/<owner>/<repo>/commits/HEAD \
     -H "Accept: application/vnd.github.sha"
   ```
2. Add an entry to `.claude-plugin/marketplace.json` (one per skill):

   ```json
   {
     "name": "<skill-name>",
     "source": {
       "source": "git-subdir",
       "url": "https://github.com/<owner>/<repo>",
       "path": "<path/to/skill-folder>",
       "ref": "main",
       "sha": "<sha-from-step-1>"
     },
     "description": "..."
   }
   ```
3. Regenerate the README catalog — it is a projection of `marketplace.json`,
   never hand-edited:

   ```bash
   node scripts/gen-readme.js
   ```

   For a source repo not already listed, add its group to
   `scripts/catalog-meta.json` first (`{ "repo": "<owner>/<repo>", "tagline":
   "<short label>", "kind": "skill" }`) — the generator throws without one.
4. Done. The branch `customManager` in `renovate.json` matches every entry of this
   shape (github `url` + `path` + `ref: "main"`/`"master"` + `sha`), tracks the
   branch via the `git-refs` datasource, and opens SHA-bump PRs that merge
   themselves (automerge). Entries from the same repo are grouped into a single PR.

   Prefer a tag when the upstream repo publishes semver ones (`"ref": "v1.2.3"`,
   with `sha` set to the commit that tag points at). A second `customManager`
   picks those up via the `github-tags` datasource: minor/patch bumps automerge,
   majors wait for review.

   Those two shapes — `main`/`master`, or `[prefix-]vX.Y.Z` — are the only ones
   Renovate matches. Any other `ref` fails silently: no error, the entry is just
   never updated again.

For a per-skill entry, `path` points at a folder containing `SKILL.md`. For a
whole-plugin entry, it points at the plugin root containing
`.claude-plugin/plugin.json`. When that is the repository root, use
`"source": "url"` with `url`, `ref` and `sha` and no `path`: a git-subdir `"."`
installs only the top-level files
([ADR-0033](docs/adr/0033-a-repo-root-plugin-is-a-url-entry.md)).

## Adding your own skill to a plugin

1. Create `plugins/<plugin>/skills/<name>/SKILL.md`.
2. Minimal frontmatter:

   ```yaml
   ---
   name: <name>
   description: <when and why to use it — drives automatic triggering>
   ---
   ```
3. Write the operating instructions in the body. Done — invocable as
   `/<plugin>:<name>`.

## Adding a new plugin

1. Create `plugins/<plugin-name>/.claude-plugin/plugin.json`:

   ```json
   {
     "name": "<plugin-name>",
     "description": "...",
     "version": "0.1.0",
     "author": { "name": "Filippo Merante Caparrotta" }
   }
   ```
2. Add skills under `plugins/<plugin-name>/skills/`.
3. Register the plugin in `.claude-plugin/marketplace.json` by adding an entry to
   the `plugins` array (the `source` is relative to the repo root, e.g.
   `"./plugins/<plugin-name>"`).

To ship a **bundle** instead, give its `plugin.json` a `dependencies` array and
**no** artifact directories: shipping no `skills/`, `commands/`, `hooks/` or
`agents/` directory is precisely what `scripts/catalog.js` derives to spot one,
which is what routes it to the bundle table instead of **Available skills**.

## Validating

The `validate` workflow runs the checks below on pull requests, so run them
before opening one. `claude plugin validate` alone covers neither the README's
generated regions nor command/skill name collisions:

```
bash scripts/run-tests.sh                       # every node test; CI runs this same script
node scripts/gen-readme.js --check              # README's generated regions match the catalog; local descriptions ≤ 500 chars; no artifact count on a branch pin
node scripts/gen-skills-tree.js --verify-paths  # classify artifacts and build in temp, including overlays
node scripts/check-renovate.js                  # Renovate regexes cover every external entry; no orphan packageRules; harness CLIs in workflows pinned and claimed
sha_base="$(git merge-base HEAD origin/main)"
node scripts/check-sha-history.js "$sha_base"   # no pinned sha moved behind, diverged or onto another history, unless historyReviewed records the move
node scripts/check-whole-sources.js --classified # every external repo is whole or curated in ADR-0014, every curated one has a curation baseline
node scripts/check-name-collisions.js           # what validate does NOT cover
node scripts/check-licence-holders.js           # a licence naming several copyright holders credits each in author.name
claude plugin validate .                        # marketplace + all local plugins
bash scripts/actionlint.sh                      # workflow syntax and the shell in run: steps; needs docker
```

`bash scripts/validate.sh --catalog-only` runs this list in one command. For full
validation without changing your checkout, use `bash scripts/validate.sh --isolated`:
it snapshots committed, staged, unstaged and non-ignored untracked files into a
disposable worktree, runs the offline tests first, then materializes projections
and runs their checks and package smokes. The temporary worktree is removed on
success or failure. `--projection-diff` regenerates in the same disposable worktree
and counts changed projection files per catalog entry, without running checks.
The bare command instead checks already-materialized outputs in place. See [distribution validation](docs/agents/distribution-validation.md)
for delegated work and its acceptance matrix.

Output must be clean — warnings count as failures. Exit 75 means every check
passed except the Codex upgrade smoke's git clone, which timed out on a slow
link (#438); CI runs that smoke on the pull request. The pi and Codex
integration workflows run on every pull request and skip their smoke when the
pull request touches none of their `push.paths` (ADR-0054); otherwise they
materialize the current revision in their workspaces before running package
smoke tests. Committed projection comparisons remain in the post-merge `regenerate` workflow because a catalog-only SHA bump
makes those projections stale by design. To check one plugin on its own:
`claude plugin validate ./plugins/agent-report-guard`.

## Versioning

Bump the `version` (SemVer) of the **one** plugin you changed, and leave the
others alone. It lives in that plugin's own `.claude-plugin/plugin.json` — the
single source of truth; local entries in `marketplace.json` carry no `version`.

`fix:` → patch, `feat:` → minor, breaking → major — except that below `1.0.0` a
breaking change is a **minor**, and every local plugin here is still pre-1.0.

The bumped version *is* the release: merging the PR to `main` ships it. Skip the
bump only for changes that leave every plugin's behaviour alone — repo docs,
`renovate.json`, this README.

## Decisions and vocabulary

- [`docs/adr/`](docs/adr/) — one file per decision, carrying the reasoning and
  the options that lost. Read the ADR a rule cites before you change that rule,
  and write a new one when you settle a question the next reader would otherwise
  reopen. Three worth starting with:
  [ADR-0010](docs/adr/0010-vendor-a-shared-skills-tree-on-main.md), why the
  vendored tree exists at all;
  [ADR-0011](docs/adr/0011-the-regeneration-pr-merges-itself.md), why its
  regeneration PR merges itself; and
  [ADR-0008](docs/adr/0008-whole-plugin-entries-cover-commands.md), why a few
  entries point at a whole plugin instead of a single skill.
- [`GLOSSARY.md`](GLOSSARY.md) — the domain glossary, and the naming authority.
  *Bundle*, *projection*, *overlay*, *guard* and *spawn* are
  defined terms there, each narrower than its everyday sense.
- [`CLAUDE.md`](CLAUDE.md) — the operating instructions for agents working in
  this repo.
