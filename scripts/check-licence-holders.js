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
// An entry whose path is a plugin root takes its author from the manifest, so it
// is skipped. The licence read is the entry folder's own, else the repo root's.
//
// Usage: node scripts/check-licence-holders.js   (exit 1 on a missing holder, 2 on a fetch error)

const { readCatalog, isExternal, entryPath, repoOf } = require('./catalog.js');

const LICENCE_FILES = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'LICENCE', 'LICENCE.md', 'COPYING'];

// Pure: the holders a licence text names, one per `Copyright` notice, without
// years, emails, URLs, parentheticals or a trailing "MIT License:". The Apache
// template line and prose about copyright ("copyright notice", "copyright license")
// name nobody.
function holders(text) {
  const found = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /\bcopyright\s+(?:\(c\)\s*|©\s*)*((?:\d{4}|present)(?:\s*[-–,]\s*(?:\d{4}|present))*\s*,?\s*)?(.*)$/i.exec(line);
    if (!m || !m[1] || /\[/.test(m[2])) continue;
    const holder = m[2]
      .replace(/<[^>]*>|\([^)]*\)/g, '')
      .replace(/,?\s*[\w.-]+ licen[cs]e:?\s*$/i, '')
      .replace(/[\s.,;:]+$/, '')
      .trim();
    if (holder && !found.includes(holder)) found.push(holder);
  }
  return found;
}

// Pure: comparable core of a name — lower case, no punctuation, no company suffix.
const core = (name) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')
  .replace(/\b(?:inc|llc|ltd|corp|corporation|gmbh)\b/g, ' ').replace(/\s+/g, ' ').trim();

// Pure: holders of a multi-holder licence that `author` does not credit.
function missingHolders(author, text) {
  const all = holders(text);
  if (all.length < 2) return [];
  const credited = core(author || '');
  return all.filter((holder) => !credited.includes(core(holder)));
}

const cache = new Map();
// raw.githubusercontent.com spends no API quota; anything but 200 or 404 throws.
function raw(repo, sha, file) {
  const key = `${repo}@${sha}/${file}`;
  if (!cache.has(key)) {
    cache.set(key, fetch(`https://raw.githubusercontent.com/${key.replace('@', '/')}`).then(async (res) => {
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`${key}: ${res.status}`);
      return res.text();
    }));
  }
  return cache.get(key);
}

async function licenceOf(repo, sha, dir) {
  for (const prefix of dir ? [dir, ''] : ['']) {
    for (const name of LICENCE_FILES) {
      const text = await raw(repo, sha, prefix + name);
      if (text !== null) return { file: prefix + name, text };
    }
  }
  return null;
}

async function check(entry) {
  const sub = entryPath(entry);
  const dir = sub === '.' ? '' : `${sub}/`;
  const [repo, sha] = [repoOf(entry), entry.source.sha];
  if (await raw(repo, sha, `${dir}.claude-plugin/plugin.json`)) return null;
  const licence = await licenceOf(repo, sha, dir);
  if (!licence) return null; // gen-skills-tree refuses a source with no licence
  const missing = missingHolders(entry.author && entry.author.name, licence.text);
  return missing.length ? { entry, file: licence.file, missing } : null;
}

async function main() {
  const results = await Promise.all(readCatalog().plugins.filter(isExternal).map(check));
  const failures = results.filter(Boolean);
  if (!failures.length) return console.log('Every multi-holder licence is credited in its entry\'s author.');
  for (const { entry, file, missing } of failures) {
    console.error(`${entry.name}: ${repoOf(entry)}/${file} also names ${missing.map((h) => `"${h}"`).join(', ')}, ` +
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

module.exports = { holders, missingHolders };
