#!/usr/bin/env node
// Self-check for check-licence-holders.js. Run: node scripts/check-licence-holders.test.js
//
// The first case is the shape that shipped past add time: text-to-cad's pcb
// licence, whose second notice credits KiStack's author.
const assert = require('assert');
const { holders, missingHolders, licencesAt } = require('./check-licence-holders.js');

const pcb = [
  'MIT License',
  '',
  'Copyright (c) 2026 Thompson Labs LLC',
  '',
  'The above copyright notice and this permission notice shall be included in all',
  'copies or substantial portions of the Software.',
  '',
  '---',
  '',
  'Portions adapted from KiStack, https://github.com/BackplaneWorks/kistack,',
  'Copyright 2026 American Embedded, LLC, MIT License:',
].join('\n');

assert.deepStrictEqual(holders(pcb), ['Thompson Labs LLC', 'American Embedded, LLC'], 'both notices, prose skipped');
assert.deepStrictEqual(missingHolders('Thompson Labs LLC', pcb), ['American Embedded, LLC'], 'the missed holder is caught');
assert.deepStrictEqual(missingHolders('Thompson Labs LLC and American Embedded, LLC', pcb), [], 'crediting both clears it');

// One holder is never checked: the catalog writes a person's name for a handle.
assert.deepStrictEqual(missingHolders('Leon Lin', 'Copyright (c) 2026 Leonxlnx'), [], 'a single holder passes');

// The Apache template and its prose name nobody; a year with no holder names nobody.
const apache = 'Grant of Copyright License. ... copyright license to reproduce,\n   Copyright [yyyy] [name of copyright owner]\nCopyright 2026 Anton Babenko';
assert.deepStrictEqual(holders(apache), ['Anton Babenko'], 'template and prose skipped');
assert.deepStrictEqual(holders('Copyright (c) 2025\n'), [], 'a bare year names nobody');

// A notice needs (c)/© or a year, not both: Microsoft writes no year.
assert.deepStrictEqual(holders('Copyright (c) Microsoft Corporation.'), ['Microsoft Corporation']);
assert.deepStrictEqual(holders('the above copyright notice and this permission notice'), [], 'prose names nobody');

// One notice can name two holders.
const pair = 'Copyright (c) 2026 Matt Van Horn and Trevin Chow';
assert.deepStrictEqual(holders(pair), ['Matt Van Horn', 'Trevin Chow']);
assert.deepStrictEqual(missingHolders('Matt Van Horn', pair), ['Trevin Chow'], 'the second of a pair is caught');

// Credit is on whole words: "Al" is not credited by "Alice".
assert.deepStrictEqual(missingHolders('Alice and Bob', 'Copyright 2026 Al\nCopyright 2026 Bob'), ['Al']);

// Licence files are named as gen-skills-tree names them, in the folder itself only.
const files = ['skills/x/MIT-LICENSE', 'skills/x/SKILL.md', 'skills/x/sub/LICENSE', 'LICENSE', 'license-check.sh'];
assert.deepStrictEqual(licencesAt(files, 'skills/x'), ['skills/x/MIT-LICENSE']);
assert.deepStrictEqual(licencesAt(files, ''), ['LICENSE'], 'a tool named license-* is not terms');

// Parentheticals, emails and URLs are not part of the name.
assert.deepStrictEqual(
  holders('Copyright (c) 2026 Mario Montanari\nCopyright (c) 2026 Renato Romano (modifiche del fork)\nCopyright (c) 2025-PRESENT Anthony Fu <https://github.com/antfu>'),
  ['Mario Montanari', 'Renato Romano', 'Anthony Fu'],
);

// Company suffixes and punctuation do not count against a credit.
assert.deepStrictEqual(missingHolders('Cloudflare and GitHub', 'Copyright 2025 Cloudflare, Inc.\nCopyright 2024 GitHub Inc.'), []);

console.log('check-licence-holders: all assertions passed');
