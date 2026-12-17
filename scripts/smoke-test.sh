#!/usr/bin/env bash
# Teste de ponta a ponta do ASTRA contra um ambiente rodando (Compose ou Kubernetes).
#   ./scripts/smoke-test.sh http://localhost:8080/api     (docker compose)
#   ./scripts/smoke-test.sh http://localhost:30080/api    (kind / k8s)
# Valida: cadastro, login, rota protegida, upload de 2 vídeos válidos + 1 inválido,
# processamento em paralelo, status ERRO no inválido e download do .zip.
set -euo pipefail

API="${1:-http://localhost:8080/api}"
DIR="$(cd "$(dirname "$0")/.." && pwd)/samples"
EMAIL="smoke-$(date +%s)-$RANDOM@astra.dev"
TIMEOUT="${TIMEOUT:-120}"
json() { python3 -c "import sys,json; d=json.load(sys.stdin); print($1)"; }

echo "→ API: $API"
code=$(curl -s -o /dev/null -w '%{http_code}' "$API/videos")
[ "$code" = "401" ] || { echo "✗ rota protegida retornou $code (esperado 401)"; exit 1; }
echo "✓ /videos sem token → 401"

curl -sf -XPOST "$API/auth/register" -H 'content-type: application/json' \
  -d "{\"name\":\"Smoke\",\"email\":\"$EMAIL\",\"password\":\"123456\"}" >/dev/null
TOKEN=$(curl -sf -XPOST "$API/auth/login" -H 'content-type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"123456\"}" | json 'd["token"]')
echo "✓ cadastro e login"

for f in video-exemplo.mp4 video-exemplo.mp4 video-invalido.mp4; do
  curl -sf -XPOST "$API/videos" -H "authorization: Bearer $TOKEN" -F "video=@$DIR/$f" >/dev/null
done
echo "✓ 3 vídeos enviados"

for i in $(seq 1 "$TIMEOUT"); do
  STATUS=$(curl -sf "$API/videos" -H "authorization: Bearer $TOKEN" | json '" ".join(sorted(v["status"] for v in d["data"]))')
  [ "$STATUS" = "CONCLUIDO CONCLUIDO ERRO" ] && break
  sleep 1
done
echo "  status: $STATUS"
[ "$STATUS" = "CONCLUIDO CONCLUIDO ERRO" ] || { echo "✗ processamento não terminou em ${TIMEOUT}s"; exit 1; }
echo "✓ 2 concluídos + 1 com erro"

ID=$(curl -sf "$API/videos" -H "authorization: Bearer $TOKEN" | json '[v["id"] for v in d["data"] if v["status"]=="CONCLUIDO"][0]')
TMP=$(mktemp)
curl -sf -o "$TMP" "$API/videos/$ID/download" -H "authorization: Bearer $TOKEN"
FRAMES=$(python3 -c "import zipfile,sys; print(len(zipfile.ZipFile(sys.argv[1]).namelist()))" "$TMP")
rm -f "$TMP"
[ "$FRAMES" -gt 0 ] || { echo "✗ zip vazio"; exit 1; }
echo "✓ download do zip com $FRAMES frames"
echo "SMOKE TEST OK"
