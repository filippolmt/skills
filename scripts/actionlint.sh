#!/usr/bin/env bash
# Lints the workflows with the pinned actionlint image, which bundles shellcheck for
# the shell in run: steps. One place, for validate.sh and the `validate` workflow.
# The files go in as a tar stream: with a mounted docker socket a bind mount resolves
# on the host, where validate.sh's disposable worktree does not exist.
set -euo pipefail
cd "$(dirname "$0")/.."
# actionlint finds the project root by its .git.
tar -cf - .github | docker run --rm -i --entrypoint sh rhysd/actionlint:1.7.12 -c \
  'mkdir -p /tmp/repo/.git && cd /tmp/repo && tar -xf - && exec actionlint -color'
