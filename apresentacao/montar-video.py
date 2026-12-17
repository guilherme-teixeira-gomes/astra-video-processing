#!/usr/bin/env python3
"""
Monta o vídeo final da apresentação: slides + demo gravada + narração.

  python3 montar-video.py            -> midia/astra-apresentacao.mp4
  python3 montar-video.py --previa   -> mesma montagem sem áudio (tempo estimado), para revisar o corte

Entradas (geradas por gravar-demo.js e gerar-voz.sh):
  midia/slides/sNN.png, midia/demo.mp4, midia/marcas.json, midia/audio/<trecho>.mp3
Cada trecho dura o tempo da fala dele. Nas cenas da demo, se a fala for mais longa
que a cena, o último quadro fica congelado até a fala terminar.
"""
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
M = ROOT / "midia"
TMP = M / "segmentos"
PREVIA = "--previa" in sys.argv
LEAD, TAIL, FADE = 0.4, 0.8, 0.25  # respiro antes/depois da fala e fade entre cenas

# (trecho de narração, visual): "sNN" = slide; ("demo", início, fim) = cena da demo pelas marcas
ROTEIRO = [
    ("01-abertura", "s01"),
    ("02-problema", "s02"),
    ("03-requisitos", "s03"),
    ("04-arquitetura", "s04"),
    ("05-resiliencia", "s05"),
    ("06-fluxo", "s06"),
    ("07-infra", "s07"),
    ("08-demo-abertura", "s08"),
    ("09-demo-cadastro", ("demo", "cadastro", "upload")),
    ("10-demo-upload", ("demo", "upload", "concluido")),
    ("11-demo-download", ("demo", "concluido", "mailpit")),
    ("12-demo-email", ("demo", "mailpit", "rabbitmq")),
    ("13-demo-rabbitmq", ("demo", "rabbitmq", "grafana")),
    ("14-demo-grafana", ("demo", "grafana", "fim")),
    ("15-encerramento", "s09"),
]


def run(cmd):
    subprocess.run(cmd, check=True)


def duracao(arquivo: Path) -> float:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(arquivo)],
        check=True, capture_output=True, text=True,
    ).stdout
    return float(out.strip())


def tempo_fala(trecho: str) -> tuple[float, Path | None]:
    audio = M / "audio" / f"{trecho}.mp3"
    if not PREVIA and audio.exists():
        return duracao(audio), audio
    if not PREVIA:
        sys.exit(f"Falta a narração {audio.relative_to(ROOT)} (rode ./gerar-voz.sh) ou use --previa")
    palavras = len((ROOT / "narracao" / f"{trecho}.txt").read_text().split())
    return palavras / 2.4, None  # ~145 palavras por minuto


def main():
    marcas = json.loads((M / "marcas.json").read_text())
    TMP.mkdir(parents=True, exist_ok=True)
    partes = []
    total = 0.0

    for i, (trecho, visual) in enumerate(ROTEIRO):
        fala, audio = tempo_fala(trecho)
        saida = TMP / f"{i:02d}-{trecho}.mp4"

        if isinstance(visual, str):
            dur = LEAD + fala + TAIL
            entrada_v = ["-loop", "1", "-framerate", "30", "-t", f"{dur:.3f}", "-i", str(M / "slides" / f"{visual}.png")]
            filtro_v = "[0:v]format=yuv420p"
        else:
            _, ini, fim = visual
            cena = marcas[fim] - marcas[ini]
            dur = max(cena, LEAD + fala + TAIL)
            congela = max(0.0, dur - cena)
            entrada_v = ["-ss", f"{marcas[ini]:.3f}", "-t", f"{cena:.3f}", "-i", str(M / "demo.mp4")]
            filtro_v = f"[0:v]tpad=stop_mode=clone:stop_duration={congela:.3f},format=yuv420p"

        filtro_v += f",fade=t=in:st=0:d={FADE},fade=t=out:st={dur - FADE:.3f}:d={FADE}[v]"

        if audio:
            entrada_a = ["-i", str(audio)]
            atraso = int(LEAD * 1000)
            filtro_a = f"[1:a]aresample=48000,adelay={atraso}|{atraso},apad,atrim=0:{dur:.3f}[a]"
        else:
            entrada_a = ["-f", "lavfi", "-t", f"{dur:.3f}", "-i", "anullsrc=r=48000:cl=stereo"]
            filtro_a = "[1:a]anull[a]"

        run(["ffmpeg", "-loglevel", "error", "-y", *entrada_v, *entrada_a,
             "-filter_complex", f"{filtro_v};{filtro_a}", "-map", "[v]", "-map", "[a]",
             "-t", f"{dur:.3f}", "-r", "30", "-c:v", "libx264", "-preset", "medium", "-crf", "20",
             "-c:a", "aac", "-b:a", "192k", "-ac", "2", str(saida)])
        partes.append(saida)
        print(f"{total:6.1f}s  {trecho:<20} {dur:5.1f}s")
        total += dur

    lista = TMP / "lista.txt"
    lista.write_text("".join(f"file '{p}'\n" for p in partes))
    final = M / ("astra-apresentacao-previa.mp4" if PREVIA else "astra-apresentacao.mp4")
    run(["ffmpeg", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(lista),
         "-c", "copy", "-movflags", "+faststart", str(final)])
    m, s = divmod(int(total), 60)
    print(f"\nPronto: {final}  ({m}min{s:02d}s)")
    if total > 600:
        print("ATENÇÃO: passou de 10 minutos.")


if __name__ == "__main__":
    main()
