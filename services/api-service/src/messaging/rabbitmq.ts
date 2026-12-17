import amqplib, { ConfirmChannel } from "amqplib";
import { QUEUE, assertTopology } from "./topology";

let connection: any = null;
let channel: ConfirmChannel | null = null;

export async function connectRabbitMQ(): Promise<ConfirmChannel> {
  if (channel) return channel;
  const url = process.env.RABBITMQ_URL || "amqp://guest:guest@localhost:5672";
  connection = await amqplib.connect(url);
  // Confirm channel: o broker confirma que gravou a mensagem antes de respondermos ao usuário
  channel = await connection.createConfirmChannel();
  await assertTopology(channel!);
  connection.on("close", () => { channel = null; connection = null; });
  return channel!;
}

export async function publishVideoJob(payload: object): Promise<void> {
  const ch = await connectRabbitMQ();
  // persistent + fila durável: a mensagem sobrevive a reinício do broker
  ch.sendToQueue(QUEUE, Buffer.from(JSON.stringify(payload)), { persistent: true });
  await ch.waitForConfirms();
}

export { QUEUE };
