#!/bin/bash
# Run on the Mac after reviewing the prepared one-time installation.
set -euo pipefail
ssh -t -o IdentitiesOnly=yes -i /Users/ilija/.ssh/alina_server deploy@45.155.171.121 \
  'sudo python3 /srv/alina-preprod/deployments/autodeploy-20261211/install.py --public-key /srv/alina-preprod/deployments/autodeploy-20261211/github-preprod.pub'
gh variable set DEPLOY_ENABLED --repo IlliasUA/tatoo_project --env preprod --body true
gh workflow run deploy.yml --repo IlliasUA/tatoo_project --ref main -f target=preprod
echo 'Preprod deployment enabled. Follow the run in GitHub Actions.'
