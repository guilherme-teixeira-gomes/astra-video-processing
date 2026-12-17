import { Channel, ConsumeMessage } from "amqplib";
import { ProcessVideoUseCase } from "../useCases/ProcessVideoUseCase";
import { videosProcessed, videosError, videosRetried, videosDeadLettered, processingDuration } from "../services/metrics";
import { QUEUE, MAX_RETRIES } from "./topology";

export interface UseCase { execute(job: any): Promise<void> }

/**
 * Trata uma mensagem da fila.
 * - Erros do vídeo (corrompido etc.) são tratados no use case: status ERRO + e-mail.
 * - Erros de infraestrutura (banco fora, disco cheio...) chegam aqui: a mensagem é
 *   reenviada até MAX_RETRIES vezes e, depois disso, vai para a DLQ. Nunca é descartada.
 */
export async function handleMessage(
  ch: Channel,
  msg: ConsumeMessage,
  useCase: UseCase = new ProcessVideoUseCase(),
  delay: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<void> {
  let job: any;
  try {
    job = JSON.parse(msg.content.toString());
  } catch {
    // mensagem malformada: não adianta tentar de novo, vai direto para a DLQ
    videosDeadLettered.inc();
    ch.nack(msg, false, false);
    return;
  }

  const end = processingDuration.startTimer();
  try {
    await useCase.execute(job);
    videosProcessed.inc();
    ch.ack(msg);
  } catch (err) {
    videosError.inc();
    const retries = Number(msg.properties.headers?.["x-retries"] || 0);
    console.error(JSON.stringify({ level: "error", message: "erro no processamento", videoId: job?.videoId, retries, error: (err as Error).message }));

    if (retries < MAX_RETRIES) {
      await delay(1000 * 2 ** retries); // backoff exponencial: 1s, 2s, 4s
      ch.sendToQueue(QUEUE, msg.content, { persistent: true, headers: { "x-retries": retries + 1 } });
      ch.ack(msg);
      videosRetried.inc();
    } else {
      ch.nack(msg, false, false); // dead-letter -> video.process.dlq
      videosDeadLettered.inc();
    }
  } finally {
    end();
  }
}
