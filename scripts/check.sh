#!/usr/bin/env bash

set -euo pipefail

# Ctrl-C must stop the whole run. Each step is a separate command, and an
# interrupted one can still exit 0, so `set -e` would let the script carry on
# to the next step instead of quitting.
trap 'echo; echo "check: interrupted" >&2; exit 130' INT

pnpm run format
pnpm run spell-check
pnpm run shellcheck
pnpm run lint
pnpm run type-check
pnpm run knip
