const fs = require('fs');
const path = require('path');
const { posix, validatePortableRuntime, frontmatterHooks } = require('./distribution.js');
const { isExternal } = require('./catalog.js');

// Drop a projected skill's Claude-only frontmatter hooks (ADR-0038); true when any were dropped.
function dropClaudeHooks(dir) {
  const file = path.join(dir, 'SKILL.md');
  const { ids, withoutHooks } = frontmatterHooks(fs.readFileSync(file, 'utf8'), file);
  if (ids.length) fs.writeFileSync(file, withoutHooks);
  return ids.length > 0;
}

// Copy a skill folder into a projection without its Claude-only frontmatter hooks.
function copySkill(source, destination) {
  copySelfContained(source, destination);
  dropClaudeHooks(destination);
}

function copySelfContained(source, destination) {
  fs.mkdirSync(destination, { recursive: true });
  for (const item of fs.readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, item.name);
    const to = path.join(destination, item.name);
    if (item.isDirectory()) copySelfContained(from, to);
    else if (item.isSymbolicLink()) {
      const target = fs.realpathSync(from);
      if (fs.statSync(target).isDirectory()) copySelfContained(target, to);
      else {
        fs.copyFileSync(target, to);
        fs.chmodSync(to, fs.statSync(target).mode & 0o777);
      }
    } else if (item.isFile()) {
      fs.copyFileSync(from, to);
      fs.chmodSync(to, fs.statSync(from).mode & 0o777);
    }
  }
}

// The `name` and `description` of a SKILL.md, from its YAML frontmatter. Both
// agents require both fields, so a skill missing either is not a skill we can
// vendor. Deliberately not a YAML parser: the two lines we need are flat.
function parseFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return {};
  const field = (k) => {
    const f = new RegExp(`^${k}:[ \\t]*(.*)$`, 'm').exec(m[1]);
    if (!f) return undefined;
    const v = f[1].trim().replace(/^['"]|['"]$/g, '');
    return v === '>' || v === '|' ? undefined : v;
  };
  return { name: field('name'), description: field('description') };
}

// A file of an external entry, upstream at the pinned sha; null for a local plugin.
const upstreamUrl = (plugin, kind, repoPath) => (isExternal(plugin)
  ? `${plugin.source.url}/${kind}/${plugin.source.sha}/${repoPath}`
  : null);

function validateSkillName(name) {
  if (typeof name !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || name.length > 64) {
    throw new Error(`invalid skill name ${name || '(missing)'}`);
  }
  return name;
}

// Validate all portable names before a writer touches its destination. Legacy
// discovery has no dispositions; Codex may supply a different native skill file.
function validatePortableArtifacts(entry, harness) {
  for (const artifact of entry.artifacts.filter((item) =>
    ['skill', 'command', 'agent'].includes(item.kind) &&
    (!harness || item.dispositions?.[harness]?.disposition !== 'unsupported'))) {
    const sourcePath = harness === 'codex' && artifact.dispositions?.codex?.sourcePath;
    if (artifact.kind === 'skill') {
      const file = sourcePath ? path.join(entry.repoRoot, sourcePath) : path.join(entry.sourceRoot, artifact.path);
      const name = parseFrontmatter(fs.readFileSync(file, 'utf8')).name;
      if (!name && harness !== 'codex') throw new Error(`entry ${entry.name}: ${artifact.path} has no frontmatter name`);
      validateSkillName(name);
    } else if (!sourcePath) convertedSkillName(entry, artifact);
  }
}

// Read only the scalar subset we can validate without a YAML dependency; never
// silently skip an invocation hidden in an unsupported YAML representation.
function validateDefaultPrompt(file, names) {
  if (!fs.existsSync(file)) return;
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*#/.test(line) || !/\bdefault_prompt["']?\s*:/.test(line)) continue;
    const fail = () => { throw new Error(`${file}:${i + 1}: unsupported default_prompt YAML; use a single-line plain or quoted string`); };
    const match = /^( *)(?:default_prompt|"default_prompt"|'default_prompt'):[ \t]*(.*)$/.exec(line);
    if (!match) fail();
    const next = lines.slice(i + 1).find((item) => item.trim() && !/^\s*#/.test(item));
    if (next && next.search(/\S/) > match[1].length) fail();
    const raw = match[2];
    let prompt;
    if (raw.startsWith('"')) {
      const quoted = /^("(?:[^"\\]|\\.)*")[ \t]*(?:#.*)?$/.exec(raw);
      if (!quoted) fail();
      try { prompt = JSON.parse(quoted[1]); } catch { fail(); }
    } else if (raw.startsWith("'")) {
      const quoted = /^'((?:[^']|'')*)'[ \t]*(?:#.*)?$/.exec(raw);
      if (!quoted) fail();
      prompt = quoted[1].replaceAll("''", "'");
    } else {
      if (!raw || /^[>|&*!\[\]{}%@`]/.test(raw) || /:\s/.test(raw)) fail();
      prompt = raw.replace(/\s+#.*$/, '');
    }
    // Codex skill names are lowercase kebab-case; uppercase/underscore shell
    // variables such as $HOME and $TF_VAR_region are not skill invocations.
    for (const invocation of prompt.matchAll(/\$([a-z0-9]+(?:-[a-z0-9]+)*)(?![A-Za-z0-9_-])/g)) {
      if (!names.has(invocation[1])) {
        throw new Error(`${file}: default_prompt invokes $${invocation[1]}, but no such skill exists in this generated distribution`);
      }
    }
  }
}

function validateSkillDirectories(skillsRoot) {
  const skills = fs.readdirSync(skillsRoot, { withFileTypes: true });
  const names = new Set(skills.filter((skill) => skill.isDirectory()).map((skill) => skill.name));
  for (const skill of skills) {
    if (!skill.isDirectory()) throw new Error(`unexpected entry in skills/: ${skill.name}`);
    const root = path.join(skillsRoot, skill.name);
    const walk = (dir) => {
      for (const child of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, child.name);
        if (child.isSymbolicLink()) throw new Error(`${file}: generated package contains symlink`);
        if (child.isDirectory()) walk(file);
        else if (child.name.endsWith('.md')) validatePortableRuntime(file);
      }
    };
    walk(root);
    const file = path.join(root, 'SKILL.md');
    if (!fs.existsSync(file)) throw new Error(`${skill.name}: missing SKILL.md`);
    const text = fs.readFileSync(file, 'utf8');
    // The generated check reads the projection as is: a hook that reached it is a leak.
    if (frontmatterHooks(text, file).ids.length) throw new Error(`${file}: Claude-only frontmatter hooks leaked into a projection (ADR-0038)`);
    const { name } = parseFrontmatter(text);
    validateSkillName(name);
    if (name !== skill.name) throw new Error(`${skill.name}: directory does not match skill name ${name}`);
    if (!/^description:[ \t]*(?:\S.*|[>|])[ \t]*$/m.test(text)) throw new Error(`${skill.name}: missing skill description`);
    validateDefaultPrompt(path.join(root, 'agents', 'openai.yaml'), names);
  }
}

const LICENCE = 'LICEN[SC]ES?|COPYING';
const ATTRIBUTION = `${LICENCE}|NOTICES?|THIRD[-_ ]?PARTY(?:[-_ ]?(?:NOTICES?|LICEN[SC]ES?))?`;
const TEXT_EXTENSION = /\.(?:md|markdown|txt|rst|adoc|html?)$/i;
// Code and data beside the terms, never terms themselves: license-check.sh, license.json.
const CODE_EXTENSION = /\.(?:sh|bash|zsh|ps1|py|rb|pl|js|mjs|cjs|ts|tsx|go|rs|json|ya?ml|toml)$/i;

// [<PREFIX>-]<stem>[<Variant>][.<text extension>]: MIT-LICENSE, LICENSE-MIT, COPYING.LESSER,
// ThirdPartyNotices.txt. Prefix and variant start upper-case; a lower-case tail is a tool, not terms.
function hasStem(name, stem) {
  const matches = (candidate) => {
    const tail = candidate.match(new RegExp(`^(?:${stem})(.*)$`, 'i'))?.[1];
    return tail !== undefined && /^(?:[-_.][A-Z0-9][A-Za-z0-9.-]*)?$/.test(tail.replace(TEXT_EXTENSION, ''));
  };
  return matches(name) || matches(name.replace(/^[A-Z0-9]+[-_]/, ''));
}
// The bare licence, which a skill's own copy overrides; a variant is an additional licence.
const isPlainLicence = (name) => new RegExp(`^(?:${LICENCE})$`, 'i').test(name.replace(TEXT_EXTENSION, ''));

const filesIn = (dir, stem) => fs.readdirSync(dir, { withFileTypes: true })
  .filter((item) => item.isFile() && hasStem(item.name, stem)).map((item) => item.name).sort();
const licencesIn = (dir) => filesIn(dir, LICENCE);
// A file name that holds licence terms: LICENSE, MIT-LICENSE, COPYING.LESSER, LICENSE.md.
const isLicenceName = (name) => hasStem(name, LICENCE);

function requireRedistributionLicence(entry, plugin) {
  const licences = licencesIn(entry.repoRoot);
  if (isExternal(plugin) && !licences.length) {
    throw new Error(`entry ${entry.name}: ${plugin.source.url} ships no licence — no licence, no right to redistribute`);
  }
  return licences;
}

function copyAttribution(repoRoot, destination) {
  const rejectSymlink = (file) => {
    if (fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error(`${file}: attribution destination contains symlink`);
    }
  };
  rejectSymlink(destination);
  // An upstream root file that reads like terms but fails hasStem would vanish from every copy unnoticed.
  for (const item of fs.readdirSync(repoRoot, { withFileTypes: true })) {
    if (item.isFile() && /licen[sc]e|copying|notice/i.test(item.name) && !hasStem(item.name, ATTRIBUTION) && !CODE_EXTENSION.test(item.name)) {
      throw new Error(`${path.join(repoRoot, item.name)}: looks like a licence file but is not a recognised licence name; extend hasStem in scripts/portable-artifacts.js`);
    }
  }
  for (const name of filesIn(repoRoot, ATTRIBUTION)) {
    const source = path.join(repoRoot, name);
    let target = path.join(destination, name);
    rejectSymlink(target);
    if (fs.existsSync(target)) {
      if (isPlainLicence(name) || fs.readFileSync(source).equals(fs.readFileSync(target))) continue;
      // Keep both the skill's notice and the upstream root attribution.
      target = path.join(destination, 'upstream-attribution', name);
      rejectSymlink(path.dirname(target));
      rejectSymlink(target);
      fs.mkdirSync(path.dirname(target), { recursive: true });
    }
    fs.copyFileSync(source, target);
  }
}

function addProvenance(entry, plugin, destination, sourcePath, transformation) {
  requireRedistributionLicence(entry, plugin);
  copyAttribution(entry.repoRoot, destination);
  if (fs.existsSync(path.join(destination, 'SOURCE.md'))) return;
  const upstream = upstreamUrl(plugin, 'tree', sourcePath) ?? sourcePath;
  fs.writeFileSync(path.join(destination, 'SOURCE.md'), [
    '# Source', '',
    `- **Source**: ${upstream}`,
    `- **Catalog entry**: \`${entry.name}\``,
    `- **Transformation**: ${transformation}`,
    '',
  ].join('\n'));
}

const convertedSkillName = (entry, artifact) => validateSkillName(`${entry.name}-${path.basename(artifact.path, path.extname(artifact.path))}`);

// A converted skill lands in skills/<name>/, not next to its source, so a relative link
// upstream wrote from commands/ or agents/ no longer resolves. Point it at the sibling
// skill the same entry ships, or else at the file upstream; leave anything else alone.
// Inline links (bare or <bracketed>, with or without a title) and reference
// definitions are rewritten; code, fenced or inline, is not: a path there is an
// example, not a link.
const encodePath = (relative) => relative.split('/').map(encodeURIComponent).join('/');
const INLINE_LINK = /(\]\(\s*)(<[^>\n]+>|[^)\s]+)((?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?\s*\))/g;
const REFERENCE = /^( {0,3}\[[^\]\n]+\]:[ \t]*)(<[^>\n]+>|\S+)/gm;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

function rewriteRelativeLinks(body, sourceFile, entry, plugin) {
  const siblings = new Map(entry.artifacts.filter((item) => item.kind === 'skill').map((item) => {
    const dir = path.dirname(path.join(entry.sourceRoot, item.path));
    return [dir, parseFrontmatter(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8')).name];
  }));
  const repoint = (target) => {
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('/') || target.startsWith('#')) return null;
    const [file, anchor = ''] = target.split(/(?=#)/);
    let resolved;
    try {
      resolved = path.resolve(path.dirname(sourceFile), decodeURIComponent(file));
    } catch {
      return null;
    }
    if (!resolved.startsWith(entry.sourceRoot + path.sep) || !fs.existsSync(resolved)) return null;
    for (const [dir, name] of siblings) {
      if (!name || (resolved !== dir && !resolved.startsWith(dir + path.sep))) continue;
      return `../${name}/${encodePath(posix(path.relative(dir, resolved)))}${anchor}`;
    }
    const url = upstreamUrl(plugin, 'blob', encodePath(posix(path.relative(entry.repoRoot, resolved))));
    return url && `${url}${anchor}`;
  };
  const rewrite = (match, open, raw, close = '') => {
    const angled = raw.startsWith('<');
    const target = repoint(angled ? raw.slice(1, -1) : raw);
    return target ? `${open}${angled ? `<${target}>` : target}${close}` : match;
  };
  const prose = (text) => text.split(/(`+[^`\n]*`+)/).map((part, i) => (i % 2 ? part : part
    .replace(INLINE_LINK, rewrite)
    .replace(REFERENCE, (match, open, raw) => rewrite(match, open, raw)))).join('');

  // Line by line, so a fence opened by ``` or ~~~ (indented up to three spaces) closes
  // only on the same marker, as CommonMark has it.
  const out = [];
  let fence = null;
  let run = [];
  const flush = () => {
    if (run.length) out.push(prose(run.join('\n')));
    run = [];
  };
  for (const line of body.split('\n')) {
    const marker = FENCE.exec(line)?.[1];
    if (fence) {
      out.push(line);
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null;
    } else if (marker) {
      flush();
      out.push(line);
      fence = marker;
    } else {
      run.push(line);
    }
  }
  flush();
  return out.join('\n');
}

function writeConvertedSkill(entry, plugin, artifact, destination) {
  requireRedistributionLicence(entry, plugin);
  const source = path.join(entry.sourceRoot, artifact.path);
  const text = fs.readFileSync(source, 'utf8');
  const description = parseFrontmatter(text).description ||
    `${artifact.kind === 'agent' ? 'Run' : 'Execute'} the ${path.basename(artifact.path, path.extname(artifact.path))} workflow from ${entry.name}.`;
  const name = convertedSkillName(entry, artifact);
  const body = rewriteRelativeLinks(text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, ''), source, entry, plugin);
  fs.mkdirSync(destination, { recursive: true });
  fs.writeFileSync(path.join(destination, 'SKILL.md'), `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n\n${body}`);
  addProvenance(entry, plugin, destination, artifact.path, `Converted ${artifact.kind} to a deterministic namespaced Agent Skill; relative links repointed at sibling skills or the upstream file.`);
  return name;
}

module.exports = { copySkill, dropClaudeHooks, licencesIn, isLicenceName, requireRedistributionLicence, copyAttribution, addProvenance, convertedSkillName, copySelfContained, parseFrontmatter, validateSkillName, validatePortableArtifacts, validateSkillDirectories, writeConvertedSkill };
