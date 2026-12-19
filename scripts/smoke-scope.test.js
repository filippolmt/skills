const { test } = require('node:test');
const assert = require('node:assert');
const { pushPaths, inScope, API_FILE_CAP } = require('./smoke-scope');

const trigger = (...paths) => `on:\n  push:\n    branches: [main]\n    paths:\n${paths.map((p) => `      - ${p}\n`).join('')}\njobs:\n`;

test('matches exact files and directory globs only', () => {
  const paths = ['skills/**', 'LICENSE'];
  assert.strictEqual(inScope(['skills/tdd/SKILL.md'], paths), true);
  assert.strictEqual(inScope(['LICENSE'], paths), true);
  assert.strictEqual(inScope(['LICENSE.md', 'skillsx/a', 'README.md'], paths), false);
  assert.strictEqual(inScope([], paths), false);
});

test('runs when the API file list may be truncated', () => {
  const files = Array.from({ length: API_FILE_CAP }, (_, i) => `docs/${i}.md`);
  assert.strictEqual(inScope(files, ['skills/**']), true);
});

test('reads the push paths of a workflow', () => {
  assert.deepStrictEqual(pushPaths(trigger('skills/**', 'LICENSE')), ['skills/**', 'LICENSE']);
});

// An entry it cannot match would never match any file and skip the smoke silently.
test('rejects a trigger it cannot read', () => {
  assert.throws(() => pushPaths('on:\n  pull_request:\njobs:\n'), /no push trigger/);
  assert.throws(() => pushPaths('on:\n  push:\n    branches: [main]\njobs:\n'), /lists no paths/);
  for (const entry of ['"*.md"', "'skills/**'", 'LICENSE # licence', 'docs/*.md']) {
    assert.throws(() => pushPaths(trigger(entry)), /unsupported path pattern/, entry);
  }
});
