#!/usr/bin/env node
// Decide whether a pull request touches what a harness smoke covers (ADR-0054).
// The covered paths are the workflow's own `push.paths`, so one list serves both
// events. Usage: node scripts/smoke-scope.js <workflow.yml> < changed-files
// Prints `run=true` or `run=false`, ready for $GITHUB_OUTPUT.
const fs = require('node:fs');

// The pulls/files API lists at most 3000 files; a list that long may be cut.
const API_FILE_CAP = 3000;

function pushPaths(workflow) {
  const block = workflow.match(/^  push:\n([\s\S]*?)(?=^  \w|^jobs:)/m);
  if (!block) throw new Error('workflow has no push trigger');
  const paths = [...block[1].matchAll(/^      - (.+)$/gm)].map((match) => match[1]);
  if (!paths.length) throw new Error('push trigger lists no paths');
  for (const pattern of paths) {
    // Only bare exact files and `dir/**` are matched here; a glob, quote or comment
    // would be read literally, never match, and skip the smoke silently.
    if (/[*?[\]{}!'"#\s]/.test(pattern.replace(/\/\*\*$/, ''))) throw new Error(`unsupported path pattern: ${pattern}`);
  }
  return paths;
}

function matches(file, pattern) {
  return pattern.endsWith('/**') ? file.startsWith(pattern.slice(0, -2)) : file === pattern;
}

function inScope(files, paths) {
  if (files.length >= API_FILE_CAP) return true;
  return files.some((file) => paths.some((pattern) => matches(file, pattern)));
}

if (require.main === module) {
  const [workflowFile] = process.argv.slice(2);
  if (!workflowFile) {
    console.error('usage: node scripts/smoke-scope.js <workflow.yml> < changed-files');
    process.exit(2);
  }
  const paths = pushPaths(fs.readFileSync(workflowFile, 'utf8'));
  const files = fs.readFileSync(0, 'utf8').split('\n').filter(Boolean);
  console.log(`run=${inScope(files, paths)}`);
}

module.exports = { pushPaths, inScope, API_FILE_CAP };
