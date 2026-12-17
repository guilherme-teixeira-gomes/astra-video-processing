#!/usr/bin/env bash
# Gera a narração de cada trecho (narracao/*.txt) com a sua voz no ElevenLabs.
#
# 1) Crie apresentacao/.env (fica fora do git) com:
#      ELEVENLABS_API_KEY=sua_chave
#      ELEVENLABS_VOICE_ID=id_da_sua_voz      # ElevenLabs → Voices → sua voz → "Copy voice ID"
# 2) ./gerar-voz.sh            (gera só o que falta)
#    ./gerar-voz.sh --refazer  (regera tudo; ou apague um mp3 para regerar só ele)
set -euo pipefail
cd "$(dirname "$0")"
[ -f .env ] && set -a && . ./.env && set +a
: "${ELEVENLABS_API_KEY:?defina ELEVENLABS_API_KEY no apresentacao/.env}"
: "${ELEVENLABS_VOICE_ID:?defina ELEVENLABS_VOICE_ID no apresentacao/.env}"
MODEL="${ELEVENLABS_MODEL:-eleven_multilingual_v2}"

mkdir -p midia/audio
for txt in narracao/*.txt; do
  id=$(basename "$txt" .txt); out="midia/audio/$id.mp3"
  if [ -s "$out" ] && [ "${1:-}" != "--refazer" ]; then echo "• $id (já existe)"; continue; fi
  body=$(python3 -c 'import json,sys; print(json.dumps({"text": open(sys.argv[1]).read().strip(), "model_id": sys.argv[2], "voice_settings": {"stability": 0.5, "similarity_boost": 0.8, "style": 0.15, "use_speaker_boost": True}}))' "$txt" "$MODEL")
  code=$(curl -sS -o "$out.tmp" -w '%{http_code}' -X POST \
    "https://api.elevenlabs.io/v1/text-to-speech/$ELEVENLABS_VOICE_ID?output_format=mp3_44100_128" \
    -H "xi-api-key: $ELEVENLABS_API_KEY" -H "content-type: application/json" -d "$body")
  if [ "$code" != "200" ]; then echo "✗ $id: HTTP $code — $(head -c 300 "$out.tmp")"; rm -f "$out.tmp"; exit 1; fi
  mv "$out.tmp" "$out"; echo "✓ $id"
done
echo "Narração pronta em midia/audio/. Agora: python3 montar-video.py"
