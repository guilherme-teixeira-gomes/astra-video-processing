import client from "prom-client";

export const register = new client.Registry();
client.collectDefaultMetrics({ register });

export const videosProcessed = new client.Counter({
  name: "astra_videos_processed_total",
  help: "Total de mensagens processadas (vídeo concluído ou marcado como ERRO)",
  registers: [register],
});

export const videosError = new client.Counter({
  name: "astra_videos_error_total",
  help: "Total de falhas de infraestrutura no processamento",
  registers: [register],
});

export const videosFailed = new client.Counter({
  name: "astra_videos_failed_total",
  help: "Total de vídeos com status ERRO (vídeo inválido/corrompido)",
  registers: [register],
});

export const videosRetried = new client.Counter({
  name: "astra_videos_retried_total",
  help: "Total de mensagens reenviadas para nova tentativa",
  registers: [register],
});

export const videosDeadLettered = new client.Counter({
  name: "astra_videos_dead_lettered_total",
  help: "Total de mensagens enviadas para a DLQ",
  registers: [register],
});

export const queueDepth = new client.Gauge({
  name: "astra_queue_messages",
  help: "Mensagens aguardando na fila",
  labelNames: ["queue"],
  registers: [register],
});

export const processingDuration = new client.Histogram({
  name: "astra_processing_duration_seconds",
  help: "Tempo de processamento de um vídeo",
  buckets: [1, 5, 10, 30, 60, 120, 300, 600],
  registers: [register],
});
