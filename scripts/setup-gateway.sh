#!/usr/bin/env bash
set +x
set -euo pipefail
umask 077

if [[ ! -t 0 ]]; then
  printf 'Run this command in your local terminal to enter the key privately.\n' >&2
  exit 1
fi

read -r -p 'Gateway base URL (Enter for https://gateway.truefoundry.ai): ' base_url
base_url=${base_url:-https://gateway.truefoundry.ai}
read -r -p 'Exact model ID from the TrueFoundry code snippet: ' model
read -r -s -p 'TrueFoundry Gateway key (hidden): ' key
printf '\n'
if ! [[ "$base_url" =~ ^https://gateway\.truefoundry\.ai(/[a-zA-Z0-9._/-]*)?$ &&
        "$model" =~ ^[a-zA-Z0-9._:/-]+$ &&
        "$key" =~ ^[a-zA-Z0-9._~+/=-]+$ ]]; then
  printf 'Check the URL, model ID and key format. Nothing was saved.\n' >&2
  exit 1
fi
scratch=$(mktemp .env.gateway.XXXXXX)
trap 'rm -f -- "$scratch"' EXIT
printf 'NORI_MODEL_PROVIDER=gateway\nNORI_GATEWAY_BASE_URL=%s\nNORI_GATEWAY_MODEL=%s\nNORI_GATEWAY_API_KEY=%s\n' \
  "$base_url" "$model" "$key" > "$scratch"
unset key
mv -f -- "$scratch" .env.gateway
printf 'Saved .env.gateway with owner-only permissions. Run npm run live:gateway.\n'
