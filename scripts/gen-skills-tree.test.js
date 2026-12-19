// Self-check for gen-skills-tree.js. Run: node scripts/gen-skills-tree.test.js
// Exercises the pure surface — parseFrontmatter, vendorList, renderSource,
// treeFingerprint — plus build()'s three loud failures, which are the whole point of
// the generator and so must not be left to CI. build() takes its checkout as a
// dependency, so those run against fake repositories on disk, with no network.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const {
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
} = require('./gen-skills-tree.js');
const { entryPath } = require('./catalog.js');

const gitsub = (name, p) => ({
  name,
  source: { source: 'git-subdir', url: 'https://github.com/acme/skills', path: p, sha: 'deadbeef' },
});
const PLUGINS = [
  { name: 'mode-router', source: './plugins/mode-router' },
  gitsub('tdd', 'skills/tdd'),
  gitsub('grilling', 'skills/grilling'),
  gitsub('other', 'skills/other'),
];

test('parseFrontmatter reads name and description, quoted or bare', () => {
  assert.deepEqual(parseFrontmatter('---\nname: tdd\ndescription: "Test first."\n---\n# Body'), {
    name: 'tdd',
    description: 'Test first.',
  });
});

test('parseFrontmatter survives a folded description without inventing one', () => {
  // `description: >` continues on the following lines. We only need `name`, and
  // a wrong one-line description would be worse than none.
  const { name, description } = parseFrontmatter('---\nname: glab\ndescription: >\n  GitLab CLI.\n---\n');
  assert.equal(name, 'glab');
  assert.equal(description, undefined);
});

test('parseFrontmatter returns nothing when there is no frontmatter', () => {
  assert.deepEqual(parseFrontmatter('# Just a heading\n'), {});
});

test('vendorList takes every git-subdir entry, never a local plugin', () => {
  assert.deepEqual(vendorList(PLUGINS).map((e) => e.name), ['tdd', 'grilling', 'other']);
});

test('renderSource records the commit, the licence and the entry it came from', () => {
  const md = renderSource({
    entry: 'tdd',
    repo: 'acme/skills',
    sha: 'abc123',
    dir: 'skills/tdd',
    licences: ['LICENSE', 'LICENSE-CONTENT'],
  });
  assert.match(md, /do not edit/);
  assert.match(md, /https:\/\/github\.com\/acme\/skills\/tree\/abc123\/skills\/tdd/);
  assert.match(md, /\*\*Commit\*\*: `abc123`/);
  assert.match(md, /\*\*Licence\*\*: `LICENSE`, `LICENSE-CONTENT`, copied beside this file/);
  assert.doesNotMatch(md, /Overlay applied/);
});

test('renderSource names the overlay when one was applied', () => {
  const md = renderSource({ entry: 'tdd', repo: 'a/b', sha: 'x', dir: '.', licences: ['LICENSE'], overlay: 'tdd.patch' });
  assert.match(md, /\*\*Overlay applied\*\*: `overlays\/tdd\.patch`/);
});

test('treeFingerprint is empty for a missing tree and stable for the same content', () => {
  const a = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-a-'));
  const b = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-b-'));
  try {
    assert.equal(treeFingerprint(path.join(a, 'nope')), '');
    for (const d of [a, b]) {
      fs.mkdirSync(path.join(d, 'tdd'));
      fs.writeFileSync(path.join(d, 'tdd', 'SKILL.md'), 'same');
    }
    assert.equal(treeFingerprint(a), treeFingerprint(b));
    fs.writeFileSync(path.join(b, 'tdd', 'SKILL.md'), 'different');
    assert.notEqual(treeFingerprint(a), treeFingerprint(b));
  } finally {
    fs.rmSync(a, { recursive: true, force: true });
    fs.rmSync(b, { recursive: true, force: true });
  }
});

test('treeFingerprint sees a file added, not only a file changed', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-c-'));
  try {
    fs.writeFileSync(path.join(d, 'SKILL.md'), 'x');
    const before = treeFingerprint(d);
    fs.writeFileSync(path.join(d, 'SOURCE.md'), 'y');
    assert.notEqual(before, treeFingerprint(d));
  } finally {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

// --- pruning ------------------------------------------------------------------

test('a breaking bump is a minor below 1.0.0 and a major above', () => {
  assert.equal(breakingBump('0.1.3'), '0.2.0');
  assert.equal(breakingBump('1.4.2'), '2.0.0');
});

test('a prune that empties a source repo drops its ADR-0014 rows and catalog-meta records', () => {
  const entry = (name, repo) => ({ name, source: { source: 'git-subdir', url: `https://github.com/${repo}`, path: name } });
  const before = [entry('a', 'o/gone'), entry('b', 'o/gone'), entry('c', 'o/kept'), { name: 'local', source: './plugins/local' }];
  assert.deepEqual(orphanedSources(before, [before[2], before[3]]), ['o/gone']);
  assert.deepEqual(orphanedSources(before, [before[1], before[2]]), []);

  const adr = ['| `o/gone` | curated | |', '| `o/kept` | whole | |', '| `o/gone` | `x` | reason |', 'prose `o/gone`'].join('\n');
  assert.equal(dropSourceRows(adr, ['o/gone']), ['| `o/kept` | whole | |', 'prose `o/gone`'].join('\n'));

  const meta = [
    '{',
    '  "groups": [',
    '    { "repo": "o/kept", "tagline": "k", "kind": "skill" },',
    '    { "repo": "o/gone", "tagline": "g", "kind": "skill" }',
    '  ],',
    '  "curationBaseline": {',
    '    "o/gone": "1111",',
    '    "o/kept": "2222"',
    '  },',
    '  "historyReviewed": {',
    '    "o/gone": { "from": "1111", "to": "3333" }',
    '  }',
    '}',
    '',
  ].join('\n');
  assert.deepEqual(JSON.parse(dropSourceMeta(meta, ['o/gone'])), {
    groups: [{ repo: 'o/kept', tagline: 'k', kind: 'skill' }],
    curationBaseline: { 'o/kept': '2222' },
    historyReviewed: {},
  });
});

test('a historyReviewed record leaves once no entry is pinned at its from', () => {
  const ext = (name, repo, sha) => ({ name, source: { source: 'git-subdir', url: `https://github.com/${repo}`, path: name, ref: 'v1', sha } });
  const reviewed = { 'o/live': { from: 'a', to: 'b' }, 'o/spent': { from: 'a', to: 'b' } };
  assert.deepEqual(spentReviews(reviewed, [ext('x', 'o/live', 'a'), ext('y', 'o/spent', 'b')]), ['o/spent']);
  assert.deepEqual(spentReviews(undefined, []), []);

  const meta = [
    '{',
    '  "historyReviewed": {',
    '    "o/live": { "from": "a", "to": "b" },',
    '    "o/spent": { "from": "a", "to": "b" }',
    '  },',
    '  "curationBaseline": {',
    '    "o/spent": "1111"',
    '  }',
    '}',
    '',
  ].join('\n');
  assert.deepEqual(JSON.parse(dropReviews(meta, ['o/spent'])), {
    historyReviewed: { 'o/live': { from: 'a', to: 'b' } },
    curationBaseline: { 'o/spent': '1111' },
  });
  assert.equal(dropReviews(meta, []), meta);
});

test('pruneManifest drops a helper from a bundle and bumps its version', () => {
  const m = { name: 'triage-bundle', version: '0.1.0', dependencies: ['triage', 'grilling', 'domain-modeling'] };
  assert.deepEqual(pruneManifest(m, ['grilling'], true), { ...m, version: '0.2.0', dependencies: ['triage', 'domain-modeling'] });
});

test('pruneManifest leaves a manifest that names none of the pruned alone', () => {
  assert.equal(pruneManifest({ name: 'x-bundle', version: '0.1.0', dependencies: ['x'] }, ['grilling'], true), null);
  assert.equal(pruneManifest({ name: 'guard', version: '0.1.0' }, ['grilling'], false), null);
});

test('pruneManifest refuses what a script should not settle', () => {
  // mode-router is not a bundle: its hook routes to the modes it depends on.
  assert.throws(() => pruneManifest({ name: 'mode-router', version: '0.9.0', dependencies: ['caveman', 'ponytail'] }, ['caveman'], false), /not a bundle/);
  // A bundle losing the skill it is named after.
  assert.throws(() => pruneManifest({ name: 'triage-bundle', version: '0.1.0', dependencies: ['triage', 'grilling'] }, ['triage'], true), /the skill it bundles for/);
});

test('formatLike keeps a one-line array on one line and a multi-line one multi-line', () => {
  const one = '{\n  "name": "a",\n  "dependencies": ["x", "y", "z"]\n}\n';
  assert.equal(formatLike(one, { name: 'a', dependencies: ['x', 'z'] }), '{\n  "name": "a",\n  "dependencies": ["x", "z"]\n}\n');
  const multi = JSON.stringify({ name: 'a', dependencies: ['x', 'y'] }, null, 2) + '\n';
  assert.equal(formatLike(multi, { name: 'a', dependencies: ['x'] }), JSON.stringify({ name: 'a', dependencies: ['x'] }, null, 2) + '\n');
});

// --- build(), against fake repositories -------------------------------------
//
// The three throws below are the generator's reason to exist: each one is a way a
// skill could go missing in silence. A fake checkout is enough to exercise them.

function fakeRepo(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-repo-'));
  for (const [rel, body] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, body);
  }
  return dir;
}

const skill = (name) => `---\nname: ${name}\ndescription: Does ${name}.\n---\n# ${name}\n`;
const entry = (name, p) => ({
  name,
  source: { source: 'git-subdir', url: 'https://github.com/acme/skills', path: p, sha: 'abc123def456' },
});

function withBuild(files, plugins, fn) {
  const repo = fakeRepo(files);
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-tree-'));
  const dest = path.join(sandbox, 'skills');
  fs.mkdirSync(dest);
  const overlays = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-overlays-'));
  try {
    return fn({ dest, plugins, deps: { checkout: () => repo, overlays } });
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(dest, { recursive: true, force: true });
    fs.rmSync(overlays, { recursive: true, force: true });
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
}

test('build throws, naming the entry, when a path does not resolve at its sha', () => {
  withBuild(
    { LICENSE: 'MIT', 'skills/tdd/SKILL.md': skill('tdd') },
    [entry('tdd', 'skills/tdd'), entry('gone', 'skills/renamed-away')],
    ({ dest, plugins, deps }) => {
      assert.throws(() => build(dest, plugins, deps), /will not resolve[\s\S]*gone/);
    }
  );
});

test('unresolved names exactly the entries whose path is gone at their sha', () => {
  withBuild(
    { LICENSE: 'MIT', 'skills/tdd/SKILL.md': skill('tdd') },
    [{ name: 'mode-router', source: './plugins/mode-router' }, entry('tdd', 'skills/tdd'), entry('gone', 'skills/renamed-away')],
    ({ plugins, deps }) => {
      assert.deepEqual(unresolved(plugins, deps), ['gone']);
    }
  );
});

// A plugin that IS its upstream repo is a url entry with no `path` (ADR-0033): it
// resolves to the checkout's root and vendors the skills nested inside it.
test('a url entry resolves to the repo root and vendors its nested skills', () => {
  const whole = { name: 'whole', source: { source: 'url', url: 'https://github.com/acme/skills', ref: 'v1.0.0', sha: 'abc123def456' } };
  withBuild(
    { LICENSE: 'MIT', '.claude-plugin/plugin.json': '{"name":"whole"}', 'skills/tdd/SKILL.md': skill('tdd') },
    [whole],
    ({ dest, plugins, deps }) => {
      assert.deepEqual(vendorList(plugins).map((e) => e.name), ['whole']);
      assert.deepEqual(unresolved(plugins, deps), []);
      assert.deepEqual(build(dest, plugins, deps), ['tdd']);
    }
  );
});

// A mod is Claude-only as a whole (ADR-0034): its skills are not vendored either.
test('a mod vendors nothing, its skills included', () => {
  const mod = { name: 'mod', source: { source: 'url', url: 'https://github.com/acme/skills', ref: 'v1.0.0', sha: 'abc123def456' } };
  withBuild(
    {
      LICENSE: 'MIT',
      '.claude-plugin/plugin.json': '{"name":"mod"}',
      'hooks/hooks.json': '{"modules":["./register.ts"]}',
      'hooks/register.ts': 'export function register() {}',
      'skills/tdd/SKILL.md': skill('tdd'),
    },
    [mod],
    ({ dest, plugins, deps }) => {
      assert.deepEqual(build(dest, plugins, deps), []);
      assert.deepEqual(fs.readdirSync(dest), []);
    }
  );
});

// `entryPath` normalizes once for every consumer: `./x/` and `x` are one folder,
// while a leading dot alone is part of the name.
test('entryPath strips `./` and a trailing slash, never a bare leading dot', () => {
  const at = (p) => entryPath({ source: { source: 'git-subdir', path: p } });
  assert.equal(at('./skills/tdd/'), 'skills/tdd');
  assert.equal(at('.claude/skills/x'), '.claude/skills/x');
  assert.equal(at('./'), '.');
});

test('build throws when the upstream ships no licence', () => {
  withBuild({ 'skills/tdd/SKILL.md': skill('tdd') }, [entry('tdd', 'skills/tdd')], ({ dest, plugins, deps }) => {
    assert.throws(() => build(dest, plugins, deps), /no licence, no right to redistribute/);
  });
});

test('build throws when two entries resolve to one skill name', () => {
  withBuild(
    { LICENSE: 'MIT', 'a/SKILL.md': skill('tdd'), 'b/SKILL.md': skill('tdd') },
    [entry('one', 'a'), entry('two', 'b')],
    ({ dest, plugins, deps }) => {
      // The message names both artifact keys and where the fix goes.
      assert.throws(() => build(dest, plugins, deps),
        /skill name 'tdd' comes from both one\/skill:SKILL\.md and two\/skill:SKILL\.md: .*disposition under its key in scripts\/distribution-meta\.json/);
    }
  );
});

test('build throws when a SKILL.md has no frontmatter name', () => {
  withBuild({ LICENSE: 'MIT', 'skills/x/SKILL.md': '# No frontmatter\n' }, [entry('x', 'skills/x')], ({ dest, plugins, deps }) => {
    assert.throws(() => build(dest, plugins, deps), /has no frontmatter name/);
  });
});

test('build writes the copy, the licence and SOURCE.md, and skips local plugins', () => {
  withBuild(
    { LICENSE: 'MIT text', 'skills/tdd/SKILL.md': skill('tdd'), 'skills/tdd/tests.md': 'more' },
    [{ name: 'mode-router', source: './plugins/mode-router' }, entry('tdd', 'skills/tdd')],
    ({ dest, plugins, deps }) => {
      assert.deepEqual(build(dest, plugins, deps), ['tdd']);
      assert.deepEqual(fs.readdirSync(dest), ['tdd']);
      assert.equal(fs.readFileSync(path.join(dest, 'tdd', 'LICENSE'), 'utf8'), 'MIT text');
      assert.ok(fs.existsSync(path.join(dest, 'tdd', 'tests.md')));
      const source = fs.readFileSync(path.join(dest, 'tdd', 'SOURCE.md'), 'utf8');
      assert.match(source, /\*\*Commit\*\*: `abc123def456`/);
      assert.match(source, /skills\/tdd/);
    }
  );
});

test("build keeps a skill's own licence rather than overwriting it", () => {
  withBuild(
    { LICENSE: 'repo-root licence', 'skills/tdd/SKILL.md': skill('tdd'), 'skills/tdd/LICENSE': 'the skill/s own licence' },
    [entry('tdd', 'skills/tdd')],
    ({ dest, plugins, deps }) => {
      build(dest, plugins, deps);
      assert.equal(fs.readFileSync(path.join(dest, 'tdd', 'LICENSE'), 'utf8'), 'the skill/s own licence');
    }
  );
});

test('shared inventory projects upstream, local, and converted skills together', () => {
  const repo = fakeRepo({
    LICENSE: 'MIT',
    'external/skills/core/SKILL.md': skill('core'),
    'external/agents/reviewer.md': '---\nname: reviewer\ndescription: Review.\n---\n# Review\n',
    'local/skills/local/SKILL.md': skill('local'),
  });
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'inventory-tree-'));
  const plugins = [entry('external', 'external'), { name: 'local', source: './plugins/local' }];
  const inventory = [
    {
      name: 'external', sourceRoot: path.join(repo, 'external'), repoRoot: repo, runtimeDependencies: [],
      artifacts: [
        { kind: 'skill', path: 'skills/core/SKILL.md' },
        { kind: 'agent', path: 'agents/reviewer.md' },
      ],
    },
    {
      name: 'local', sourceRoot: path.join(repo, 'local'), repoRoot: repo, runtimeDependencies: [],
      artifacts: [{ kind: 'skill', path: 'skills/local/SKILL.md' }],
    },
  ];
  try {
    assert.deepEqual(buildFromInventory(dest, plugins, inventory), ['core', 'external-reviewer', 'local']);
    for (const name of ['core', 'external-reviewer', 'local']) assert.ok(fs.existsSync(path.join(dest, name, 'SKILL.md')));
    assert.ok(fs.existsSync(path.join(dest, 'external-reviewer', 'SOURCE.md')));
    assert.ok(fs.existsSync(path.join(dest, 'local', 'SOURCE.md')));
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(dest, { recursive: true, force: true });
  }
});

test('verification applies overlays without changing upstream or committed projections', () => {
  const repo = fakeRepo({ LICENSE: 'MIT', 'external/SKILL.md': skill('core') + 'Original context.\nOriginal instruction.\n' });
  const overlays = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-overlays-'));
  const plugins = [entry('external', 'external')];
  const inventory = [{
    name: 'external', sourceRoot: path.join(repo, 'external'), repoRoot: repo,
    artifacts: [{ kind: 'skill', path: 'SKILL.md' }],
  }];
  const source = path.join(repo, 'external', 'SKILL.md');
  const patch = '--- a/SKILL.md\n+++ b/SKILL.md\n@@ -7,2 +7,2 @@\n Original context.\n-Original instruction.\n+Portable instruction.\n';
  const committed = treeFingerprint(path.join(__dirname, '..', 'skills'));
  try {
    fs.writeFileSync(path.join(overlays, 'core.patch'), patch);
    const before = treeFingerprint(repo);
    assert.deepEqual(verifyFromInventory(plugins, inventory, { overlays }), ['core']);
    assert.equal(treeFingerprint(repo), before);
    fs.writeFileSync(source, fs.readFileSync(source, 'utf8').replace('Original context.', 'New upstream context.'));
    const changed = treeFingerprint(repo);
    // The drift error names the overlay, the entry and the fix, and keeps git's own reason.
    assert.throws(() => verifyFromInventory(plugins, inventory, { overlays }),
      /core\.patch no longer applies to external at \S+: rebase it .*or delete it .*overlays\/README\.md[\s\S]*patch does not apply/);
    assert.equal(treeFingerprint(repo), changed);
    assert.equal(treeFingerprint(path.join(__dirname, '..', 'skills')), committed);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(overlays, { recursive: true, force: true });
  }
});

test('converted skills repoint relative links at the sibling skill or upstream', () => {
  const repo = fakeRepo({
    LICENSE: 'MIT',
    'external/skills/core/SKILL.md': skill('core-name'),
    'external/skills/core/references/doc.md': '# Doc\n',
    'external/skills/core/references/my doc.md': '# Spaced\n',
    'external/skills/core/references/a#b.md': '# Hash\n',
    'external/skills/stray/SKILL.md': skill('stray'),
    'external/notes.md': '# Notes\n',
    'external/commands/doctor.md': [
      '---', 'description: Doctor.', '---',
      'See [doc](../skills/core/references/doc.md#run), [notes](../notes.md), [gone](../missing.md),',
      '[site](https://example.com), [titled](../notes.md "Notes"), [angled](<../skills/core/references/my doc.md>),',
      '[encoded](../skills/core/references/my%20doc.md), [bad](50%) and [stray](../skills/stray/SKILL.md).',
      '',
      "[single](../notes.md 'Notes'), [paren](../notes.md (Notes)), [dir](../skills/core), [hash](../skills/core/references/a%23b.md),",
      'and `[inline](../notes.md)`.',
      '',
      '[ref]: ../skills/core/references/doc.md',
      '[angled-ref]: <../notes.md>',
      '',
      '```',
      '[fenced](../notes.md)',
      '```',
      '',
      '~~~md',
      '[tilde](../notes.md)',
      '```',
      '[still-tilde](../notes.md)',
      '~~~',
      '',
      '- item',
      '  ```',
      '  [indented](../notes.md)',
      '  ```',
      '',
    ].join('\n'),
  });
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'converted-links-'));
  // `stray` has a SKILL.md upstream but is no artifact of the entry: no sibling ships it.
  const inventory = [{
    name: 'external', sourceRoot: path.join(repo, 'external'), repoRoot: repo, runtimeDependencies: [],
    artifacts: [{ kind: 'skill', path: 'skills/core/SKILL.md' }, { kind: 'command', path: 'commands/doctor.md' }],
  }];
  const upstream = 'https://github.com/acme/skills/blob/abc123def456/external';
  try {
    buildFromInventory(dest, [entry('external', 'external')], inventory);
    const text = fs.readFileSync(path.join(dest, 'external-doctor', 'SKILL.md'), 'utf8');
    for (const expected of [
      '[doc](../core-name/references/doc.md#run)',
      `[notes](${upstream}/notes.md)`,
      '[gone](../missing.md)',
      '[site](https://example.com)',
      `[titled](${upstream}/notes.md "Notes")`,
      '[angled](<../core-name/references/my%20doc.md>)',
      '[encoded](../core-name/references/my%20doc.md)',
      '[bad](50%)',
      `[stray](${upstream}/skills/stray/SKILL.md)`,
      '[ref]: ../core-name/references/doc.md',
      `[single](${upstream}/notes.md 'Notes')`,
      `[paren](${upstream}/notes.md (Notes))`,
      '[dir](../core-name/)',
      '[hash](../core-name/references/a%23b.md)',
      '`[inline](../notes.md)`',
      `[angled-ref]: <${upstream}/notes.md>`,
      '[fenced](../notes.md)',
      '[tilde](../notes.md)',
      '[still-tilde](../notes.md)',
      '  [indented](../notes.md)',
    ]) assert.ok(text.includes(expected), `missing ${expected} in:\n${text}`);
    assert.match(fs.readFileSync(path.join(dest, 'external-doctor', 'SOURCE.md'), 'utf8'), /relative links repointed/);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(dest, { recursive: true, force: true });
  }
});

test('build with a null dest resolves every path and copies nothing', () => {
  withBuild(
    { LICENSE: 'MIT', 'skills/tdd/SKILL.md': skill('tdd') },
    [entry('tdd', 'skills/tdd')],
    ({ dest, plugins, deps }) => {
      assert.deepEqual(build(null, plugins, deps), []);
      assert.deepEqual(fs.readdirSync(dest), []);
    }
  );
});

test('checkout retries after a failed fetch instead of returning an incomplete cache', () => {
  const repo = fakeRepo({ 'requested.txt': 'requested commit' });
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' }).toString().trim();
  const name = `audit-cache-${path.basename(repo)}`;
  let cache;
  try {
    git('init', '-q');
    git('add', '.');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-qm', 'fixture');
    const sha = git('rev-parse', 'HEAD');
    cache = path.join(os.tmpdir(), 'skills-tree', `${name}@${sha.slice(0, 12)}`);
    assert.throws(() => checkout(name, path.join(repo, 'missing-remote'), sha));
    const result = checkout(name, repo, sha);
    assert.equal(fs.readFileSync(path.join(result, 'requested.txt'), 'utf8'), 'requested commit');
    assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: result }).toString().trim(), sha);
    assert.equal(checkout(name, path.join(repo, 'missing-remote'), sha), result);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
    if (cache) fs.rmSync(cache, { recursive: true, force: true });
  }
});

// Name validation must precede every write, not just final tree validation.
for (const builder of ['active', 'legacy']) {
  for (const name of ['../escaped', 'nested/name', 'nested\\name', '.', 'Wrong_Name', 'a'.repeat(65)]) {
    test(`${builder} rejects unsafe skill name ${name} before writing any skill`, () => {
      withBuild({ LICENSE: 'MIT', 'first/SKILL.md': skill('safe'), 'bad/SKILL.md': skill(name) },
        [entry('example', '.')], ({ dest, plugins, deps }) => {
          const inventory = [{ name: 'example', repoRoot: deps.checkout(), sourceRoot: deps.checkout(),
            artifacts: [{ kind: 'skill', path: 'first/SKILL.md' }, { kind: 'skill', path: 'bad/SKILL.md' }] }];
          assert.throws(() => builder === 'active' ? buildFromInventory(dest, plugins, inventory) : build(dest, plugins, deps), /invalid skill name/);
          assert.deepEqual(fs.readdirSync(dest), []);
        });
    });
  }
}

test('converted names are rejected before destination writes', () => {
  withBuild({ LICENSE: 'MIT', 'commands/check.md': '# Check' }, [entry('../escape', '.')], ({ dest, plugins, deps }) => {
    const inventory = [{ name: '../escape', repoRoot: deps.checkout(), sourceRoot: deps.checkout(),
      artifacts: [{ kind: 'command', path: 'commands/check.md' }] }];
    assert.throws(() => buildFromInventory(dest, plugins, inventory), /invalid skill name/);
    assert.deepEqual(fs.readdirSync(dest), []);
  });
});

// --verify-paths builds from the inventory: its collision names both inventory keys.
test('verification throws on two inventory skills with one name, naming both keys', () => {
  const repo = fakeRepo({ LICENSE: 'MIT', 'a/SKILL.md': skill('dup'), 'b/skills/dup/SKILL.md': skill('dup') });
  const plugins = [entry('one', 'a'), entry('two', 'b')];
  const inventory = [
    { name: 'one', sourceRoot: path.join(repo, 'a'), repoRoot: repo, artifacts: [{ kind: 'skill', path: 'SKILL.md', id: 'skill:SKILL.md' }] },
    { name: 'two', sourceRoot: path.join(repo, 'b'), repoRoot: repo,
      artifacts: [{ kind: 'skill', path: 'skills/dup/SKILL.md', id: 'skill:skills/dup/SKILL.md' }] },
  ];
  try {
    assert.throws(() => verifyFromInventory(plugins, inventory, {}),
      /skill name 'dup' comes from both one\/skill:SKILL\.md and two\/skill:skills\/dup\/SKILL\.md: .*scripts\/distribution-meta\.json/);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});
