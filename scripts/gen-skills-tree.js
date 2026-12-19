#!/usr/bin/env node
// gen-skills-tree — vendor the catalog's skills into `skills/`.
//
// The tree is a PROJECTION of .claude-plugin/marketplace.json, in the same sense
// the README's catalog table is: derived, checked in CI, never hand-edited. It
// exists because pi cannot address a subdirectory of somebody else's repository,
// which is what most of our external entries are — see ADR-0010 and ADR-0021.
//
// The tree lives at `skills/` because that is pi's package convention directory: a
// package is served from it with no manifest field naming it, which is why this repo
// needs no package.json. It also holds portable command/agent conversions and local
// plugin skills. Codex packages consume this same projection where possible; Claude
// installs references from the catalog.
//
// Two properties are deliberate:
//
//   - EVERY entry's `path` is resolved at its `sha`, and an unresolvable one is
//     PRUNED, never skipped: upstream deleted or renamed the folder, so the entry
//     leaves the catalog, its name leaves every bundle's `dependencies`, and the
//     regeneration PR carrying all of it names the removal. Skipping it would drop
//     a skill with nobody noticing — which is exactly how `sandbox-sdk` pointed at
//     a deleted folder for months while every check stayed green (ADR-0015).
//   - A native vendored skill is byte-identical to upstream before overlays,
//     except for Claude-only frontmatter hooks, which it drops (ADR-0038).
//     Deterministic command/agent conversions carry explicit provenance; an
//     upstream that moves under an overlay still FAILS rather than freezing.
//
// Usage:
//   node scripts/gen-skills-tree.js                 # prune, then rewrite skills/ in place
//   node scripts/gen-skills-tree.js --verify-paths  # resolve paths, classify artifacts,
//                                                   # build in temp; never change projections
//   node scripts/gen-skills-tree.js --check         # exit 1 if the tree is out of date
//                                                   # or the catalog has something to prune
//
// The two checks are for different places, and the split is load-bearing. A Renovate
// PR moves a `sha`, so the tree it finds committed is out of date BY DESIGN until
// regeneration follows — running `--check` on pull requests would turn every one of
// those PRs red and force regeneration back into them, which is the coupling the ADR
// rejects. So CI runs `--verify-paths` on PRs and `--check` only where a stale tree
// is actionable: inside the regeneration job, as the signal that there is something
// to regenerate. For the same reason `--verify-paths` does not fail on an entry
// upstream removed: the Renovate PR moving its `sha` has to merge for regeneration
// to run at all, and regeneration is where the prune happens. Verification builds
// the surviving inventory in temp too, so overlay drift fails before merge without
// comparing or rewriting the intentionally stale committed projections.
//
// The pure functions (parseFrontmatter, renderSource, vendorList, treeFingerprint,
// breakingBump, pruneManifest, formatLike) are exported for the test; the network
// and the file IO live in the CLI wrapper.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { readCatalog, isLocal, isExternal, entryPath, isBundle, repoOf, root, MARKETPLACE } = require('./catalog.js');
const { discoverArtifacts, isMod, pruneDistributionMetadata } = require('./distribution.js');
const { copySkill, dropClaudeHooks, licencesIn, requireRedistributionLicence, copyAttribution, addProvenance, convertedSkillName, parseFrontmatter, validatePortableArtifacts, validateSkillDirectories, writeConvertedSkill } = require('./portable-artifacts.js');

const TREE = path.join(root, 'skills');
const OVERLAYS = path.join(root, 'overlays');

// --- pure ------------------------------------------------------------------


// Which entries need an upstream checkout: every external entry, always. Local
// plugin artifacts are projected in a second pass; bundles remain filter snippets,
// not skill directories.
function vendorList(plugins) {
  return plugins.filter(isExternal);
}

// What lands beside every vendored copy: where it came from and under what
// licence. Written as prose rather than JSON because its reader is a human
// wondering why a directory they did not write is in their repo.
function renderSource({ entry, repo, sha, dir, licences, overlay, claudeHooks }) {
  const lines = [
    '# Source',
    '',
    'Vendored copy — **do not edit**. Regenerate with `node scripts/gen-skills-tree.js`.',
    '',
    `- **Upstream**: https://github.com/${repo}/tree/${sha}/${dir}`,
    `- **Commit**: \`${sha}\``,
    `- **Licence**: ${licences.map((name) => `\`${name}\``).join(', ')}, copied beside this file`,
    `- **Catalog entry**: \`${entry}\` in \`.claude-plugin/marketplace.json\``,
  ];
  if (overlay) lines.push(`- **Overlay applied**: \`overlays/${overlay}\``);
  if (claudeHooks) lines.push('- **Claude-only frontmatter dropped**: `hooks` (ADR-0038)');
  lines.push('');
  return lines.join('\n');
}

// A comparable digest of a directory: every file's repo-relative path, mode and
// hash, sorted. What makes `--check` a comparison rather than a re-run. The mode is
// in there because `copyDir` deliberately preserves the execute bit — a skill
// shipping a script needs it — so a bit that drifts has to fail the comparison.
function treeFingerprint(dir) {
  if (!fs.existsSync(dir)) return '';
  const out = [];
  const walk = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const abs = path.join(d, e.name);
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(abs, r);
      else {
        const mode = (fs.statSync(abs).mode & 0o777).toString(8);
        out.push(`${r}\t${mode}\t${crypto.createHash('sha1').update(fs.readFileSync(abs)).digest('hex')}`);
      }
    }
  };
  walk(dir, '');
  return out.join('\n');
}

// A breaking bump under CLAUDE.md's rule: below 1.0.0 it is a minor.
function breakingBump(version) {
  const [major, minor] = version.split('.').map(Number);
  return major < 1 ? `0.${minor + 1}.0` : `${major + 1}.0.0`;
}

// A local plugin's manifest with the pruned names out of its `dependencies` and a
// breaking bump, or null when it lists none of them. Throws on the two removals no
// script should settle: a non-bundle's dependencies are behaviour (`mode-router`'s
// hook routes to them), and a bundle losing the skill it is named after has no
// reason left to exist.
function pruneManifest(manifest, gone, bundle) {
  const deps = manifest.dependencies || [];
  const lost = deps.filter((d) => gone.includes(d));
  if (!lost.length) return null;
  if (!bundle) {
    throw new Error(`${manifest.name} depends on ${lost.join(', ')}, removed upstream — it is not a bundle, so dropping the dependency changes what it does: decide by hand`);
  }
  const primary = manifest.name.replace(/-bundle$/, '');
  if (lost.includes(primary)) {
    throw new Error(`${manifest.name} loses ${primary}, the skill it bundles for, removed upstream — remove or rework the bundle by hand`);
  }
  return { ...manifest, version: breakingBump(manifest.version), dependencies: deps.filter((d) => !lost.includes(d)) };
}

// The source repos a prune leaves with no catalog entry. Their ADR-0014 rows and
// catalog-meta records would outlive them, and `--classified` fails on a curated
// source with no entry, so the prune drops those too (ADR-0051).
function orphanedSources(before, after) {
  const kept = new Set(after.map(repoOf));
  return [...new Set(before.map(repoOf))].filter((repo) => repo && !kept.has(repo));
}

// ADR-0014 without the orphaned repos' rows: their Source repos row and every
// exclusion. The reasons stay in git history, as for a stale exclusion.
function dropSourceRows(adr, repos) {
  return adr.split('\n').filter((line) => !repos.some((r) => line.startsWith(`| \`${r}\` |`))).join('\n');
}

// catalog-meta.json without the orphaned repos' group, curation baseline and
// reviewed history move. Edited as text, because its groups are one-line objects
// `formatLike` would unfold; a record keyed by repo must therefore fit on one line.
function dropSourceMeta(meta, repos) {
  const out = meta.split('\n')
    .filter((line) => !repos.some((r) => line.includes(`"repo": "${r}"`) || line.trim().startsWith(`"${r}": `)))
    .join('\n')
    .replace(/,(\n\s*[}\]])/g, '$1');
  JSON.parse(out);
  return out;
}

// The `historyReviewed` repos whose record no entry is pinned at the `from` of any
// more: the move it approved has merged or was dropped, so it can never match again
// (ADR-0053). Regeneration runs on every push to `main`, so the record leaves with
// the first one after its move merges.
function spentReviews(reviewed, plugins) {
  const pinned = new Set(plugins.filter(isExternal).map((e) => `${repoOf(e)}@${e.source.sha}`));
  return Object.entries(reviewed || {}).filter(([repo, r]) => !pinned.has(`${repo}@${r.from}`)).map(([repo]) => repo);
}

// catalog-meta.json without those repos' `historyReviewed` lines. Edited as text,
// like dropSourceMeta, and only inside that block: `curationBaseline` is keyed by
// repo too.
function dropReviews(meta, repos) {
  const lines = meta.split('\n');
  const start = lines.findIndex((line) => line.trim().startsWith('"historyReviewed": {'));
  if (start < 0 || !repos.length) return meta;
  let end = start + 1;
  while (!lines[end].trim().startsWith('}')) end++;
  const kept = lines.slice(start + 1, end).filter((line) => !repos.some((r) => line.trim().startsWith(`"${r}": `)));
  const out = [...lines.slice(0, start + 1), ...kept, ...lines.slice(end)].join('\n').replace(/,(\n\s*[}\]])/g, '$1');
  JSON.parse(out);
  return out;
}

// `obj` as JSON in the layout of `original`: two-space indent, and an array the
// original kept on one line stays on one line. Without the second half a pruned
// manifest's diff is mostly whitespace around the one name that left.
function formatLike(original, obj) {
  let out = JSON.stringify(obj, null, 2) + '\n';
  for (const [, key] of original.matchAll(/"([^"]+)": \[[^\n\]]*\]/g)) {
    out = out.replace(new RegExp(`"${key}": \\[[^\\]]*\\]`), (m) =>
      m.replace(/\[\s+/, '[').replace(/\s+\]/, ']').replace(/,\s+/g, ', ')
    );
  }
  return out;
}

// --- impure ----------------------------------------------------------------

const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });

// One shallow checkout per (repo, sha), cached in the temp dir so a re-run and a
// `--check` in the same job do not clone twice. `--depth 1` of a bare sha is
// enough: we only ever read files at that commit.
function checkout(repo, url, sha) {
  const dir = path.join(os.tmpdir(), 'skills-tree', `${repo.replace(/\//g, '__')}@${sha.slice(0, 12)}`);
  if (fs.existsSync(path.join(dir, '.git'))) {
    try {
      if (git(dir, 'rev-parse', 'HEAD').toString().trim() === sha) return dir;
    } catch {
      // An interrupted fetch has .git but no checked-out commit.
    }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  try {
    git(dir, 'init', '-q');
    git(dir, 'remote', 'add', 'origin', url);
    git(dir, 'fetch', '-q', '--depth', '1', 'origin', sha);
    git(dir, 'checkout', '-q', 'FETCH_HEAD');
  } catch (error) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw error;
  }
  return dir;
}

// Copy a directory, explicitly. `fs.cpSync` inherits the source's directory
// modes and ownership, which is one more thing that can differ between a
// developer's machine and a CI runner — and a generated tree that differs by
// mode fails `--check` for no reason a reader could see. Directories are made
// fresh at 0o755; a file keeps its own mode, because a skill that ships a script
// needs its execute bit. `.git` never travels: a whole-plugin entry's path is
// the repo root.
function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true, mode: 0o755 });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (e.name === '.git') continue;
    const from = path.join(src, e.name);
    const to = path.join(dst, e.name);
    if (e.isSymbolicLink()) throw new Error(`${from}: generated package contains symlink`);
    else if (e.isDirectory()) copyDir(from, to);
    else if (e.isFile()) {
      fs.writeFileSync(to, fs.readFileSync(from));
      fs.chmodSync(to, fs.statSync(from).mode & 0o777);
    }
  }
}

// One vendored copy: the upstream skill folder, its licence, the overlay, then the
// Claude-only frontmatter hooks dropped (ADR-0038), recorded in `SOURCE.md`.
// `origin` is where the copy came from: what `SOURCE.md` names.
function vendorSkill(source, out, name, overlays, origin) {
  const { entry, repo, sha, repoDir } = origin;
  copyDir(source, out);
  // A skill that ships its own licence keeps it: copyAttribution never overwrites
  // it with the repo-root one, which would misstate its terms.
  copyAttribution(repoDir, out);
  const licences = licencesIn(out);
  // An overlay is a diff against the skill's own files, so it applies from
  // inside the vendored copy — `git apply` needs no repository for that.
  const patch = path.join(overlays, `${name}.patch`);
  const overlay = fs.existsSync(patch);
  if (overlay) {
    try {
      git(out, 'apply', patch);
    } catch (err) {
      throw new Error(`overlays/${name}.patch no longer applies to ${entry} at ${sha}: rebase it on the new upstream, `
        + 'or delete it if upstream dropped the lines it rewrites, and update any ADR that names it (overlays/README.md).\n'
        + String(err.stderr || err.message).trim());
    }
  }
  const claudeHooks = dropClaudeHooks(out);
  fs.writeFileSync(path.join(out, 'SOURCE.md'), renderSource({
    entry, repo, sha, dir: path.relative(repoDir, source) || '.', licences,
    overlay: overlay ? `${name}.patch` : null, claudeHooks,
  }));
}

// Where an entry's `path` lands in its checkout, and whether anything is there.
function resolveEntry(entry, fetch = checkout) {
  const repo = repoOf(entry);
  const { url, sha } = entry.source;
  const sub = entryPath(entry);
  if (!sha) throw new Error(`entry ${entry.name}: no sha to resolve — every external entry must pin one`);
  const repoDir = fetch(repo, url, sha);
  // `entryPath` spells the root `.` and normalizes a subfolder (ADR-0033).
  const rel = sub === '.' ? '' : sub;
  const abs = rel ? path.join(repoDir, rel) : repoDir;
  return { repo, sha, repoDir, rel, abs, exists: fs.existsSync(abs) };
}

// The names of the entries whose `path` no longer exists at their `sha`: what a
// regeneration prunes. Checked for EVERY entry — this is the guard a deleted or
// renamed upstream folder walks into.
function unresolved(plugins, deps = {}) {
  const fetch = deps.checkout || checkout;
  return vendorList(plugins).filter((e) => !resolveEntry(e, fetch).exists).map((e) => e.name);
}

// Take the pruned entries out of the catalog and every local plugin's
// `dependencies`, then regenerate the README, whose two regions both derive from
// them. Manifest dependencies and distribution metadata are planned and validated
// against the surviving inventory before any writes. Unsafe runtime removals leave
// the working tree untouched. Returns the surviving plugins.
function prune(text, gone) {
  const doc = JSON.parse(text);
  doc.plugins = doc.plugins.filter((p) => !gone.includes(p.name));
  const writes = [[MARKETPLACE, formatLike(text, doc)]];
  const dependencies = new Map();
  for (const p of doc.plugins.filter(isLocal)) {
    const file = path.join(root, p.source, '.claude-plugin', 'plugin.json');
    const raw = fs.readFileSync(file, 'utf8');
    const pruned = pruneManifest(JSON.parse(raw), gone, isBundle(p));
    if (pruned) {
      writes.push([file, formatLike(raw, pruned)]);
      dependencies.set(p.name, pruned.dependencies);
    }
  }
  const { buildInventory } = require('./gen-distribution.js');
  const { inventory } = buildInventory(doc.plugins);
  const planned = inventory.map((entry) => dependencies.has(entry.name)
    ? { ...entry, declaredDependencies: dependencies.get(entry.name) } : entry);
  const metadataFile = path.join(root, 'scripts', 'distribution-meta.json');
  const rawMetadata = fs.readFileSync(metadataFile, 'utf8');
  const metadata = pruneDistributionMetadata(JSON.parse(rawMetadata), gone, planned);
  writes.push([metadataFile, formatLike(rawMetadata, metadata)]);
  const orphaned = orphanedSources(JSON.parse(text).plugins, doc.plugins);
  if (orphaned.length) {
    const adrFile = path.join(root, 'docs', 'adr', '0014-each-source-repo-is-whole-or-curated.md');
    const metaFile = path.join(root, 'scripts', 'catalog-meta.json');
    writes.push([adrFile, dropSourceRows(fs.readFileSync(adrFile, 'utf8'), orphaned)]);
    writes.push([metaFile, dropSourceMeta(fs.readFileSync(metaFile, 'utf8'), orphaned)]);
    console.log(`source repos left with no entry, dropped from ADR-0014 and catalog-meta.json:\n${orphaned.map((r) => `  ${r}`).join('\n')}`);
  }
  for (const [file, body] of writes) fs.writeFileSync(file, body);
  execFileSync('node', [path.join(root, 'scripts', 'gen-readme.js')], { stdio: 'inherit' });
  return doc.plugins;
}

// pi's tree is flat and keeps the first skill it finds per name, so a second one is
// an error that names both artifact keys and the fix.
function claimSkillName(written, name, entryName, artifact) {
  const key = `${entryName}/${artifact.id}`;
  if (written.has(name)) {
    throw new Error(`skill name '${name}' comes from both ${written.get(name)} and ${key}: pi keeps one skill per name. `
      + 'Give one of them a pi "unsupported" disposition under its key in scripts/distribution-meta.json, or rename a local one.');
  }
  written.set(name, key);
}

// Resolve every entry and copy each one's skills into `dest`. A null `dest` resolves
// and copies nothing. Returns the vendored skill names; throws on the first thing
// that would silently lose a skill — an unresolved entry included, since the CLI
// prunes those before it builds. `deps` exists so the test can hand over a fake
// checkout and exercise those throws without a network.
function buildFromInventory(dest, plugins, inventory, deps = {}) {
  const overlays = deps.overlays || OVERLAYS;
  for (const entry of inventory) {
    const plugin = plugins.find((item) => item.name === entry.name);
    if (!plugin) throw new Error(`inventory entry has no catalog entry: ${entry.name}`);
    if (entry.artifacts.some((item) => ['skill', 'command', 'agent'].includes(item.kind) && item.dispositions?.pi?.disposition !== 'unsupported')) {
      requireRedistributionLicence(entry, plugin);
    }
    validatePortableArtifacts(entry, 'pi');
  }
  const catalog = new Map(plugins.map((entry) => [entry.name, entry]));
  const written = new Map();

  for (const entry of inventory) {
    const plugin = catalog.get(entry.name);
    if (!plugin) throw new Error(`inventory entry has no catalog entry: ${entry.name}`);
    for (const artifact of entry.artifacts.filter((item) =>
      ['skill', 'command', 'agent'].includes(item.kind) && item.dispositions?.pi?.disposition !== 'unsupported')) {
      if (artifact.kind !== 'skill') {
        const name = convertedSkillName(entry, artifact);
        claimSkillName(written, name, entry.name, artifact);
        if (dest) writeConvertedSkill(entry, plugin, artifact, path.join(dest, name));
        continue;
      }

      const source = path.dirname(path.join(entry.sourceRoot, artifact.path));
      const name = parseFrontmatter(fs.readFileSync(path.join(source, 'SKILL.md'), 'utf8')).name;
      if (!name) throw new Error(`entry ${entry.name}: ${artifact.path} has no frontmatter name`);
      claimSkillName(written, name, entry.name, artifact);
      if (!dest) continue;
      const out = path.join(dest, name);
      if (isExternal(plugin)) {
        if (!licencesIn(entry.repoRoot).length) throw new Error(`entry ${entry.name}: ${repoOf(plugin)} ships no licence — no licence, no right to redistribute`);
        vendorSkill(source, out, name, overlays, { entry: entry.name, repo: repoOf(plugin), sha: plugin.source.sha, repoDir: entry.repoRoot });
      } else {
        copySkill(source, out);
        addProvenance(entry, plugin, out, path.join(plugin.source, artifact.path), 'Copied local Agent Skill into the pi package projection.');
      }
    }
  }
  return [...written.keys()].sort();
}

function verifyFromInventory(plugins, inventory, deps = {}) {
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-tree-verify-'));
  try {
    const names = buildFromInventory(staging, plugins, inventory, deps);
    validateSkillDirectories(staging);
    return names;
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

function build(dest, plugins, deps = {}) {
  const fetch = deps.checkout || checkout;
  const overlays = deps.overlays || OVERLAYS;
  const missing = [];
  const written = new Map();

  if (dest) {
    for (const entry of plugins) {
      const sourceRoot = isExternal(entry) ? resolveEntry(entry, fetch).abs : path.join(root, entry.source);
      if (!fs.existsSync(sourceRoot) || (isLocal(entry) && isBundle(entry))) continue;
      validatePortableArtifacts({ ...entry, sourceRoot, artifacts: discoverArtifacts(entry, sourceRoot) });
    }
  }

  for (const entry of vendorList(plugins)) {
    const { repo, sha, repoDir, rel, abs, exists } = resolveEntry(entry, fetch);
    if (!exists) {
      missing.push(`  ${entry.name}: ${repo}@${sha.slice(0, 7)}:${rel || '.'} does not exist`);
      continue;
    }
    if (!dest) continue;

    if (!licencesIn(repoDir).length) throw new Error(`entry ${entry.name}: ${repo} ships no licence — no licence, no right to redistribute`);

    const artifacts = discoverArtifacts(entry, abs);
    if (isMod(artifacts)) continue; // Claude-only as a whole (ADR-0034)
    const portableEntry = { name: entry.name, sourceRoot: abs, repoRoot: repoDir, artifacts };
    const skills = artifacts.filter((item) => item.kind === 'skill');
    for (const skill of skills) {
      const skillDir = path.dirname(path.join(abs, skill.path));
      const md = fs.readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8');
      const { name } = parseFrontmatter(md);
      if (!name) throw new Error(`entry ${entry.name}: ${path.relative(repoDir, skillDir)}/SKILL.md has no frontmatter name`);
      claimSkillName(written, name, entry.name, skill);

      vendorSkill(skillDir, path.join(dest, name), name, overlays, { entry: entry.name, repo, sha, repoDir });
    }

    for (const artifact of artifacts.filter((item) => ['command', 'agent'].includes(item.kind))) {
      const name = convertedSkillName(portableEntry, artifact);
      claimSkillName(written, name, entry.name, artifact);
      writeConvertedSkill(portableEntry, entry, artifact, path.join(dest, name));
    }
  }

  for (const entry of plugins.filter((item) => isLocal(item) && !isBundle(item))) {
    const sourceRoot = path.join(root, entry.source);
    const artifacts = discoverArtifacts(entry, sourceRoot);
    if (isMod(artifacts)) continue; // Claude-only as a whole (ADR-0034)
    const portableEntry = { name: entry.name, sourceRoot, repoRoot: root, artifacts };
    for (const artifact of artifacts.filter((item) => ['skill', 'command', 'agent'].includes(item.kind))) {
      let name;
      if (artifact.kind === 'skill') {
        const source = path.dirname(path.join(sourceRoot, artifact.path));
        name = parseFrontmatter(fs.readFileSync(path.join(source, 'SKILL.md'), 'utf8')).name;
        if (!name) throw new Error(`entry ${entry.name}: ${artifact.path} has no frontmatter name`);
        claimSkillName(written, name, entry.name, artifact);
        if (dest) {
          const out = path.join(dest, name);
          copySkill(source, out);
          addProvenance(portableEntry, entry, out, path.join(entry.source, artifact.path), 'Copied local Agent Skill into the pi package projection.');
        }
      } else {
        name = convertedSkillName(portableEntry, artifact);
        claimSkillName(written, name, entry.name, artifact);
        if (dest) writeConvertedSkill(portableEntry, entry, artifact, path.join(dest, name));
      }
    }
  }

  if (missing.length) {
    throw new Error(`${missing.length} catalog entr${missing.length === 1 ? 'y' : 'ies'} will not resolve:\n${missing.join('\n')}`);
  }
  return [...written.keys()].sort();
}

module.exports = {
  parseFrontmatter,
  renderSource,
  vendorList,
  treeFingerprint,
  breakingBump,
  pruneManifest,
  orphanedSources,
  dropSourceRows,
  dropSourceMeta,
  spentReviews,
  dropReviews,
  formatLike,
  unresolved,
  build,
  buildFromInventory,
  verifyFromInventory,
  checkout,
  resolveEntry,
};

// --- cli -------------------------------------------------------------------

if (require.main === module) {
  const check = process.argv.includes('--check');
  const { text, plugins: catalog } = readCatalog();
  const gone = unresolved(catalog);
  const goneList = gone.map((n) => `  ${n}`).join('\n');

  if (process.argv.includes('--verify-paths')) {
    const resolved = catalog.filter(isExternal).length - gone.length;
    console.log(`${resolved} catalog paths resolve at their pinned sha.`);
    if (gone.length) console.log(`Removed upstream, pruned by the next regeneration:\n${goneList}`);
    // Artifact classification belongs to pull-request validation too: a path can
    // still resolve while a new command, agent, hook, or MCP capability appears.
    const metadata = JSON.parse(fs.readFileSync(path.join(root, 'scripts', 'distribution-meta.json'), 'utf8'));
    const { generate } = require('./gen-distribution.js');
    const { inventory } = generate(catalog, metadata, {}, { allowMissing: true });
    console.log(`${inventory.length} catalog entries have classified Codex and pi artifacts.`);
    const names = verifyFromInventory(catalog, inventory);
    console.log(`${names.length} skills build with overlays in temp; committed projections unchanged.`);
    process.exit(0);
  }
  if (check && gone.length) {
    console.error(`the catalog lists entries removed upstream:\n${goneList}\nRun: node scripts/gen-skills-tree.js`);
    process.exit(1);
  }

  const plugins = gone.length ? prune(text, gone) : catalog;
  if (gone.length) console.log(`pruned from the catalog, removed upstream:\n${goneList}`);

  if (!check) {
    const metaFile = path.join(root, 'scripts', 'catalog-meta.json');
    const meta = fs.readFileSync(metaFile, 'utf8');
    const spent = spentReviews(JSON.parse(meta).historyReviewed, plugins);
    if (spent.length) {
      fs.writeFileSync(metaFile, dropReviews(meta, spent));
      console.log(`historyReviewed records no pin starts from any more, dropped:\n${spent.map((r) => `  ${r}`).join('\n')}`);
    }
  }

  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-tree-out-'));

  try {
    const metadata = JSON.parse(fs.readFileSync(path.join(root, 'scripts', 'distribution-meta.json'), 'utf8'));
    const { generate } = require('./gen-distribution.js');
    const { inventory } = generate(plugins, metadata);
    const names = buildFromInventory(staging, plugins, inventory);
    validateSkillDirectories(staging);

    if (check) {
      if (treeFingerprint(staging) === treeFingerprint(TREE)) {
        console.log(`skills/ is in sync (${names.length} skills).`);
        process.exit(0);
      }
      console.error('skills/ is out of date. Run: node scripts/gen-skills-tree.js');
      process.exit(1);
    }

    // pi consumes this directory; Codex packages are generated separately.
    // There is deliberately no `.agents/skills` symlink (ADR-0021).
    fs.rmSync(TREE, { recursive: true, force: true });
    copyDir(staging, TREE);
    console.log(`skills/ regenerated (${names.length} skills).`);
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

