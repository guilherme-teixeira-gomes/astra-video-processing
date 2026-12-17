import { Channel } from "amqplib";

/**
 * Topologia da fila (deve ser IDÊNTICA no api-service e no processor-service,
 * senão o RabbitMQ recusa o assertQueue com PRECONDITION_FAILED).
 *
 *  video.process  (fila durável)  --falha definitiva-->  video.dlx  -->  video.process.dlq
 *
 * Mensagens que falham por erro de infraestrutura são reenviadas até MAX_RETRIES
 * vezes; depois disso vão para a DLQ, onde ficam guardadas para análise/reprocessamento.
 * Assim nenhuma requisição é descartada.
 */
export const QUEUE = "video.process";
export const DLX = "video.dlx";
export const DLQ = "video.process.dlq";
export const MAX_RETRIES = 3;

export async function assertTopology(ch: Channel): Promise<void> {
  await ch.assertExchange(DLX, "direct", { durable: true });
  await ch.assertQueue(DLQ, { durable: true });
  await ch.bindQueue(DLQ, DLX, QUEUE);
  await ch.assertQueue(QUEUE, {
    durable: true,
    arguments: {
      "x-dead-letter-exchange": DLX,
      "x-dead-letter-routing-key": QUEUE,
    },
  });
}
