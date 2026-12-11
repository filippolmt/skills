#!/usr/bin/env node
// check-licence-holders — an external entry whose licence names several copyright
// holders credits every one of them in `author.name`.
//
// The add-external-skill rule takes a standalone skill folder's author from its
// licence. A second notice in the same file ("Portions adapted from KiStack …
// Copyright 2026 American Embedded, LLC" in text-to-cad's pcb) was missed at add
// time and caught only in review. A licence with ONE holder is not checked: the
// catalog legitimately writes "Leon Lin" for "Leonxlnx" and "Cloudflare" for
// "Cloudflare, Inc.", which no string match can tell from a mistake.
//
// A pull-request gate, not a drift report: a sha bump that brings a new holder
// goes red until the author credits it. An entry whose path is a plugin root takes
// its author from the manifest, so it is skipped. The licences read are the entry
// folder's own, else the repo root's, named as gen-skills-tree names them.
//
// NOTICE and THIRD_PARTY files stay unread: they attribute bundled material (fonts,
// brand-mark data), not the skill's authors, and archify's NOTICE repeats its
// LICENSE-MIT. A notice with neither (c) nor a year is skipped: in the catalog every
// such line is licence prose ("copyright and certain other rights"), never a holder.
//
// Usage: node scripts/check-licence-holders.js   (exit 1 on a missing holder, 2 on a fetch error)

const path = require('path');
const { readCatalog, isExternal, entryPath, repoOf } = require('./catalog.js');
const { githubApi, rawFile } = require('./github.js');
const { isLicenceName } = require('./portable-artifacts.js');

// Pure: the holders a licence text names. A notice is "Copyright" followed by
// (c)/© or a year, so prose about copyright ("copyright notice", "copyright
// license") and the Apache template's "[name of copyright owner]" name nobody.
// Years, emails, URLs, parentheticals and a trailing "MIT License:" are dropped,
// and "X and Y" names two holders.
function holders(text) {
  const found = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /\bcopyright\s+((?:\(c\)|©)\s*)?((?:\d{4}|present)(?:\s*[-–,]\s*(?:\d{4}|present))*\s*,?\s*)?(.*)$/i.exec(line);
    if (!m || (!m[1] && !m[2]) || /\[/.test(m[3])) continue;
    const named = m[3]
      .replace(/<[^>]*>|\([^)]*\)/g, '')
      .replace(/,?\s*[\w.-]+ licen[cs]e:?\s*$/i, '')
      .replace(/[\s.,;:]+$/, '');
    for (const holder of named.split(/\s+(?:and|&)\s+/i).map((h) => h.trim())) {
      if (holder && !found.includes(holder)) found.push(holder);
    }
  }
  return found;
}

// Pure: a name reduced for comparison — lower case, words only, no company suffix,
// padded so a match is on whole words ("Al" is not credited by "Alice").
const comparableName = (name) => ` ${name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')
  .replace(/\b(?:inc|llc|ltd|corp|corporation|gmbh)\b/g, ' ').replace(/\s+/g, ' ').trim()} `;

// Pure: holders of a multi-holder licence that `author` does not credit.
function missingHolders(author, text) {
  const all = holders(text);
  if (all.length < 2) return [];
  const credited = comparableName(author || '');
  return all.filter((holder) => !credited.includes(comparableName(holder)));
}

const trees = new Map();
// One tree listing per repo@sha, shared by every entry of that repo.
function treeOf(repo, sha) {
  const key = `${repo}@${sha}`;
  if (!trees.has(key)) {
    trees.set(key, githubApi(`repos/${repo}/git/trees/${sha}?recursive=1`).then((tree) => {
      if (tree.truncated) throw new Error(`${key}: tree listing truncated`);
      return tree.tree.filter((item) => item.type === 'blob').map((item) => item.path);
    }));
  }
  return trees.get(key);
}

// Pure: the licence files directly in `dir` ('' for the repo root).
const licencesAt = (files, dir) => files
  .filter((file) => path.posix.dirname(file) === (dir || '.') && isLicenceName(path.posix.basename(file))).sort();

async function check(entry) {
  const sub = entryPath(entry);
  const dir = sub === '.' ? '' : sub;
  const [repo, sha] = [repoOf(entry), entry.source.sha];
  const files = await treeOf(repo, sha);
  if (files.includes(path.posix.join(dir, '.claude-plugin/plugin.json'))) return null;
  const licences = licencesAt(files, dir).length ? licencesAt(files, dir) : licencesAt(files, '');
  const text = (await Promise.all(licences.map((file) => rawFile(repo, sha, file)))).join('\n');
  const missing = missingHolders(entry.author && entry.author.name, text);
  return missing.length ? { entry, files: licences, missing } : null;
}

async function main() {
  const results = await Promise.all(readCatalog().plugins.filter(isExternal).map(check));
  const failures = results.filter(Boolean);
  if (!failures.length) return console.log('Every multi-holder licence is credited in its entry\'s author.');
  for (const { entry, files, missing } of failures) {
    console.error(`${entry.name}: ${repoOf(entry)} ${files.join(', ')} also names ${missing.map((h) => `"${h}"`).join(', ')}, ` +
      `missing from author "${entry.author && entry.author.name}"`);
  }
  console.error('\nCredit every holder in author.name, e.g. "Thompson Labs LLC and American Embedded, LLC".');
  process.exitCode = 1;
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message);
    process.exitCode = 2;
  });
}

module.exports = { holders, missingHolders, licencesAt };
