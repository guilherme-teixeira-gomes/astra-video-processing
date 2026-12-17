'use strict';
exports.config = {
  // Sem chave (ambiente local/demo) o agente fica desligado, sem erro no log
  agent_enabled: Boolean(process.env.NEW_RELIC_LICENSE_KEY),
  app_name: [process.env.NEW_RELIC_APP_NAME || 'astra-processor-service'],
  license_key: process.env.NEW_RELIC_LICENSE_KEY,
  distributed_tracing: { enabled: true },
  logging: { level: 'info' },
  application_logging: {
    enabled: true,
    forwarding: { enabled: true },
    metrics: { enabled: true }
  },
  allow_all_headers: true
};
