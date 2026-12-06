#!/bin/bash
# Site-brain refresh: site edit -> regeneration -> Worker rebuild -> deploy.
# Run after ANY site content change (new Now/Wire/Ledger edition, new
# article, page edit). With CLOUDFLARE_API_TOKEN in the environment it
# deploys end-to-end; without it, it stops after the rebuild and prints
# the one remaining manual step.
set -e
cd "$(dirname "$0")/../.."
python3 training/tools/build_site_knowledge.py
python3 training/tools/build_worker.py
if [ -n "$CLOUDFLARE_API_TOKEN" ]; then
  cd worker
  ../training/tools/wrangler-pkg/node_modules/.bin/wrangler deploy
else
  echo "REMAINING MANUAL STEP: set CLOUDFLARE_API_TOKEN and run:"
  echo "  cd worker && ../training/tools/wrangler-pkg/node_modules/.bin/wrangler deploy"
fi
