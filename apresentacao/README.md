# Vídeo de apresentação

Gera o vídeo de até 10 minutos pedido no hackathon: slides de arquitetura, demonstração
gravada do sistema rodando e narração com a sua voz (ElevenLabs).

```bash
cd apresentacao && npm install

# 1. Suba o sistema (na raiz do repositório)
docker compose up -d --build --scale processor-service=3

# 2. Grave a demo e renderize os slides  → midia/demo.mp4, midia/slides/
node gravar-demo.js

# 3. Gere a narração com a sua voz      → midia/audio/*.mp3
#    crie apresentacao/.env com ELEVENLABS_API_KEY e ELEVENLABS_VOICE_ID
./gerar-voz.sh

# 4. Monte o vídeo                       → midia/astra-apresentacao.mp4
python3 montar-video.py
#    (ou python3 montar-video.py --previa para revisar o corte sem áudio)
```

- O texto falado fica em `narracao/` (um arquivo por cena). Edite à vontade, apague o mp3 correspondente e rode `./gerar-voz.sh` de novo.
- Os slides ficam em `slides.html` (abra no navegador para ver).
- O roteiro completo, com o que aparece em cada cena, está em [`../docs/roteiro-video.md`](../docs/roteiro-video.md).
- Para gravar com a sua própria voz no microfone, salve um mp3 por cena em `midia/audio/` com os mesmos nomes dos arquivos de `narracao/`. A montagem é a mesma.
