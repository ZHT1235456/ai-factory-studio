#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
umask 077
mkdir -p runtime
if [[ ! -s runtime/service.token ]]; then python3 -c 'import secrets; print(secrets.token_urlsafe(36))' > runtime/service.token; fi
export FACTORY_TOKEN="$(cat runtime/service.token)"
export FACTORY_NODE="${FACTORY_NODE:-$(command -v node || echo "$PWD/runtime/package/bin/node")}"
exec "${FACTORY_SERVICE_PYTHON:-python3}" -m uvicorn backend.service:app --host 127.0.0.1 --port "${FACTORY_PORT:-18609}"
