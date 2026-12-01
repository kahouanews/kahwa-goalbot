#!/bin/sh
# Contract suite runner (CONTRACT.md §14 step 6): runs the contract/ tests.
# Fails (non-zero exit) if any test file fails. Run from anywhere.
set -u
cd "$(dirname "$0")" || exit 1
fail=0
for t in contract/test-*.mjs; do
  echo "== $t"
  if ! node "$t"; then fail=1; fi
done
if [ "$fail" -eq 0 ]; then echo "contract suite: GREEN"; else echo "contract suite: RED"; fi
exit "$fail"
