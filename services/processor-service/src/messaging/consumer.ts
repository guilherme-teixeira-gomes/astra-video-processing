import amqplib, { Channel } from "amqplib";
import { queueDepth } from "../services/metrics";
import { QUEUE, DLQ, assertTopology } from "./topology";
import { handleMessage } from "./messageHandler";

let connection: any = null;
let channel: Channel | null = null;
let consumerTag: string | null = null;
let inFlight = 0;
let shuttingDown = false;

export async function startConsumer(): Promise<void> {
  const url = process.env.RABBITMQ_URL || "amqp://guest:guest@localhost:5672";
  connection = await amqplib.connect(url);
  channel = await connection.createChannel();
  await assertTopology(channel!);

  // prefetch 1: cada réplica pega um job por vez — escala horizontal somando réplicas
  channel!.prefetch(Number(process.env.PREFETCH || 1));

  // Profundidade da fila exposta no /metrics (Grafana + gatilho de autoscaling)
  setInterval(async () => {
    try {
      const main = await channel!.checkQueue(QUEUE);
      const dlq = await channel!.checkQueue(DLQ);
      queueDepth.set({ queue: QUEUE }, main.messageCount);
      queueDepth.set({ queue: DLQ }, dlq.messageCount);
    } catch { /* ignora: próxima leitura tenta de novo */ }
  }, 5000).unref();

  connection.on("close", () => {
    if (shuttingDown) return;
    console.error(JSON.stringify({ level: "error", message: "conexão com RabbitMQ perdida, encerrando para o orquestrador reiniciar" }));
    process.exit(1);
  });

  console.log(JSON.stringify({ level: "info", message: "processor consumindo a fila", queue: QUEUE }));
  const { consumerTag: tag } = await channel!.consume(QUEUE, async (msg) => {
    if (!msg) return;
    inFlight++;
    try { await handleMessage(channel!, msg); } finally { inFlight--; }
  });
  consumerTag = tag;
}

/**
 * Desligamento gracioso (SIGTERM do Kubernetes/Docker):
 * para de receber mensagens novas, espera o vídeo em andamento terminar e fecha a conexão.
 * Se o processo morrer antes, a mensagem sem ack volta para a fila e outra réplica processa.
 */
export async function stopConsumer(timeoutMs = 110_000): Promise<void> {
  shuttingDown = true;
  if (channel && consumerTag) await channel.cancel(consumerTag);
  const deadline = Date.now() + timeoutMs;
  while (inFlight > 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 500));
  try { await channel?.close(); await connection?.close(); } catch { /* já fechada */ }
}
