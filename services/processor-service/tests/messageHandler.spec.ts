import { handleMessage } from "../src/messaging/messageHandler";
import { QUEUE, MAX_RETRIES } from "../src/messaging/topology";


function fakeChannel() {
  return { ack: jest.fn(), nack: jest.fn(), sendToQueue: jest.fn() } as any;
}

function fakeMsg(body: any, retries?: number) {
  return {
    content: Buffer.from(typeof body === "string" ? body : JSON.stringify(body)),
    properties: { headers: retries === undefined ? {} : { "x-retries": retries } },
  } as any;
}

const noDelay = () => Promise.resolve();
const job = { videoId: "v1", userId: "u1", storagePath: "/x.mp4", originalName: "x.mp4" };

describe("consumer.handleMessage", () => {
  it("faz ack quando o processamento termina", async () => {
    const ch = fakeChannel();
    const useCase = { execute: jest.fn().mockResolvedValue(undefined) };
    const msg = fakeMsg(job);
    await handleMessage(ch, msg, useCase, noDelay);

    expect(useCase.execute).toHaveBeenCalledWith(job);
    expect(ch.ack).toHaveBeenCalledWith(msg);
    expect(ch.nack).not.toHaveBeenCalled();
  });

  it("reenvia a mensagem com x-retries+1 em falha de infraestrutura", async () => {
    const ch = fakeChannel();
    const useCase = { execute: jest.fn().mockRejectedValue(new Error("banco fora do ar")) };
    const msg = fakeMsg(job, 1);
    await handleMessage(ch, msg, useCase, noDelay);

    expect(ch.sendToQueue).toHaveBeenCalledWith(QUEUE, msg.content, { persistent: true, headers: { "x-retries": 2 } });
    expect(ch.ack).toHaveBeenCalledWith(msg);
    expect(ch.nack).not.toHaveBeenCalled();
  });

  it("primeira falha sem header começa a contagem em 1", async () => {
    const ch = fakeChannel();
    const useCase = { execute: jest.fn().mockRejectedValue(new Error("x")) };
    await handleMessage(ch, fakeMsg(job), useCase, noDelay);
    expect(ch.sendToQueue.mock.calls[0][2].headers["x-retries"]).toBe(1);
  });

  it("envia para a DLQ depois de esgotar as tentativas (não descarta)", async () => {
    const ch = fakeChannel();
    const useCase = { execute: jest.fn().mockRejectedValue(new Error("banco fora do ar")) };
    const msg = fakeMsg(job, MAX_RETRIES);
    await handleMessage(ch, msg, useCase, noDelay);

    expect(ch.sendToQueue).not.toHaveBeenCalled();
    expect(ch.nack).toHaveBeenCalledWith(msg, false, false);
  });

  it("mensagem malformada vai direto para a DLQ sem chamar o use case", async () => {
    const ch = fakeChannel();
    const useCase = { execute: jest.fn() };
    const msg = fakeMsg("{nao é json");
    await handleMessage(ch, msg, useCase, noDelay);

    expect(useCase.execute).not.toHaveBeenCalled();
    expect(ch.nack).toHaveBeenCalledWith(msg, false, false);
  });

  it("espera com backoff exponencial antes de reenviar (2^retries segundos)", async () => {
    jest.useFakeTimers();
    const ch = fakeChannel();
    const useCase = { execute: jest.fn().mockRejectedValue(new Error("x")) };
    const p = handleMessage(ch, fakeMsg(job, 2), useCase); // delay padrão

    await jest.advanceTimersByTimeAsync(3999);
    expect(ch.sendToQueue).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    await p;
    expect(ch.sendToQueue).toHaveBeenCalled();
    jest.useRealTimers();
  });
});
