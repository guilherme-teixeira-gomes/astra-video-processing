# ASTRA — Documentação da Arquitetura

Hackathon FIAP X · Sistema de Processamento de Vídeos

## 1. Contexto

A FIAP X apresentou aos investidores um protótipo monolítico que recebe um vídeo, extrai os frames e devolve um `.zip`. Ele não tinha autenticação, persistência, fila, testes nem forma de escalar: um pico de envios travava o servidor, e um erro no meio do processamento fazia o vídeo se perder.

O ASTRA reescreve esse fluxo como microsserviços orientados a mensagens, em que **receber** um vídeo e **processar** um vídeo são responsabilidades separadas, que escalam de forma independente.

## 2. Requisitos e como foram atendidos

| Requisito | Solução | Onde ver |
|---|---|---|
| Processar mais de um vídeo ao mesmo tempo | N réplicas do Processor consumindo a mesma fila (`prefetch=1` por réplica) | `docker compose up --scale processor-service=3`, HPA em `k8s/processor-service.yaml` |
| Não perder requisições em picos | Fila durável + mensagens persistentes + *publisher confirms* + ack manual + retry + DLQ | §6 Resiliência |
| Proteção por usuário e senha | Senha com hash bcrypt, sessão com JWT (8h), todas as rotas de vídeo exigem token | `api-service/src/middlewares/authMiddleware.ts` |
| Listagem de status por usuário | `GET /videos` retorna apenas os vídeos do dono do token | `ListVideosUseCase.ts` |
| Notificação de erro | E-mail ao usuário quando o vídeo falha (SMTP; Mailpit na demo) | `processor-service/src/services/mailer.ts` |
| Persistência | PostgreSQL (usuários e vídeos) + volume para vídeos/zips | `docs/init.sql` |
| Arquitetura escalável | Serviços *stateless*, fila no meio, HPA no Kubernetes (opção KEDA pela fila) | `k8s/` |
| Versionamento | GitHub | — |
| Testes | Jest: unitários + integração, com cobertura mínima que quebra o build; smoke test E2E | `services/*/tests`, `scripts/smoke-test.sh` |
| CI/CD | GitHub Actions: testes → validação da infra → E2E em cluster kind → publicação no GHCR → deploy | `.github/workflows/ci.yml` |
| Monitoramento | Prometheus + Grafana (dashboard provisionado), New Relic APM opcional | `monitoring/` |

## 3. Visão geral

```mermaid
flowchart LR
    U([Usuário]) -->|HTTPS| FE[Frontend<br/>React + nginx]
    FE -->|/api| API[API Service<br/>Node.js/TS]

    API -->|usuários, vídeos| PG[(PostgreSQL)]
    API -->|cache de status| RD[(Redis)]
    API -->|grava vídeo| VOL[[Volume compartilhado<br/>/data]]
    API -->|publica job<br/>persistente + confirm| MQ{{RabbitMQ<br/>video.process}}

    MQ -->|consome, prefetch=1| P1[Processor #1]
    MQ --> P2[Processor #2]
    MQ --> PN[Processor #N]
    MQ -.->|falhou 3x| DLQ{{video.process.dlq}}

    P1 & P2 & PN -->|FFmpeg: frames + zip| VOL
    P1 & P2 & PN -->|atualiza status| PG
    P1 & P2 & PN -->|erro| SMTP[SMTP / Mailpit]

    PROM[Prometheus] -.->|/metrics| API & P1 & P2 & PN
    GRAF[Grafana] -.-> PROM
```

### Componentes

| Componente | Responsabilidade | Escala |
|---|---|---|
| **Frontend** | Interface (cadastro, login, upload, lista com status em tempo real, download). O nginx também faz proxy de `/api` para a API, assim o navegador fala com uma única origem. | Horizontal, sem estado |
| **API Service** | Autenticação, recebe o upload, grava os metadados, **publica o job e responde na hora** (`201 NA_FILA`). Lista status e serve o download. Nunca processa vídeo. | Horizontal (HPA por CPU, 2–5) |
| **RabbitMQ** | Amortecedor entre recebimento e processamento. Picos viram fila, não erro. | Volume persistente |
| **Processor Service** | Worker: consome um job por vez, extrai 1 frame/s com FFmpeg, compacta em zip, atualiza o status e notifica em caso de erro. | Horizontal (HPA por CPU, 2–10; ou KEDA pela fila) |
| **PostgreSQL** | Fonte da verdade: usuários e vídeos. O API Service é dono do schema. | StatefulSet + PVC |
| **Redis** | Cache do status com TTL de 1h. É *best-effort*: se cair, a API continua lendo do Postgres. | — |
| **Prometheus + Grafana** | Métricas de negócio e de runtime, dashboard pronto. | — |
| **Mailpit** | Servidor SMTP de testes com caixa de entrada web, para demonstrar o e-mail de erro. Em produção, troca-se por SES/SendGrid só mudando `SMTP_HOST`. | — |

## 4. Fluxo de um vídeo

```mermaid
sequenceDiagram
    actor U as Usuário
    participant API as API Service
    participant DB as PostgreSQL
    participant MQ as RabbitMQ
    participant P as Processor
    participant FS as Volume /data
    participant M as SMTP

    U->>API: POST /videos (JWT + arquivo)
    API->>FS: salva /data/uploads/...
    API->>DB: INSERT video (NA_FILA)
    API->>MQ: publish {videoId,...} persistent
    MQ-->>API: confirm (gravado)
    API-->>U: 201 {status: NA_FILA}

    MQ->>P: entrega job (prefetch 1)
    P->>DB: status = PROCESSANDO
    P->>FS: FFmpeg → frames → frames.zip
    alt sucesso
        P->>DB: status = CONCLUIDO, frameCount, zipPath
    else vídeo inválido
        P->>DB: status = ERRO, errorMessage
        P->>M: e-mail "Falha no processamento"
    end
    P->>MQ: ack

    loop a cada poucos segundos
        U->>API: GET /videos
        API-->>U: lista com status
    end
    U->>API: GET /videos/:id/download
    API-->>U: frames.zip (só o dono)
```

**Estados:** `NA_FILA → PROCESSANDO → CONCLUIDO | ERRO`

## 5. Decisões de arquitetura

**Por que dois serviços e não um?** Receber um upload é rápido e limitado por I/O. Processar com FFmpeg é lento e consome CPU. Juntos, um pico de uploads disputaria CPU com o processamento e derrubaria a API. Separados, a API continua respondendo em milissegundos enquanto o processamento escala no próprio ritmo.

**Por que RabbitMQ?** O caso é uma fila de trabalho (cada job processado uma única vez por um worker qualquer), não um log de eventos para reprocessar. O RabbitMQ entrega isso nativamente: ack manual, `prefetch`, dead-letter exchange e mensagens persistentes, com operação mais simples que o Kafka.

**Por que `prefetch=1`?** Cada réplica pega um vídeo por vez. Assim a carga é dividida por igual e o paralelismo do sistema é exatamente o número de réplicas, que é o que o autoscaler controla.

**Por que PostgreSQL?** Os dados são relacionais (usuário → vídeos), precisam de consistência e de consulta por usuário e status (índices em `userId` e `status`).

**Por que volume compartilhado e não S3?** Para a demo rodar 100% local com `docker compose up`. A troca para armazenamento de objetos (S3/MinIO) fica isolada em dois pontos: a gravação do upload na API e a leitura/escrita no `VideoProcessor`. É o primeiro item dos próximos passos (§10).

**Por que Clean Architecture leve?** Controllers só tratam HTTP, e a regra de negócio fica em use cases (`RegisterUser`, `LoginUser`, `UploadVideo`, `ListVideos`, `GetVideo`, `ProcessVideo`), testados isoladamente com mocks do banco.

## 6. Resiliência: por que nenhuma requisição se perde

| Cenário | O que acontece |
|---|---|
| Pico de 1.000 uploads | A API só grava e publica. As mensagens acumulam na fila e os processors consomem no ritmo deles. O HPA/KEDA sobe réplicas. |
| RabbitMQ reinicia | Fila `durable` + mensagens `persistent` + volume: as mensagens continuam lá. |
| Broker não confirma a publicação | A API usa *confirm channel* (`waitForConfirms`): se o broker não gravar, o upload retorna erro em vez de "sucesso" falso. |
| Processor morre no meio de um vídeo | A mensagem não recebeu `ack`, e o RabbitMQ a entrega para outra réplica. |
| Deploy / scale-down (SIGTERM) | O processor para de consumir, termina o vídeo atual e sai (até 120s de *grace period*). |
| Banco fora do ar durante o processamento | Retry com backoff exponencial (1s, 2s, 4s). Depois de 3 tentativas, a mensagem vai para a **DLQ** `video.process.dlq`, sem ser descartada. Testado derrubando o Postgres. |
| Vídeo corrompido | Não adianta tentar de novo: status `ERRO`, motivo gravado e e-mail ao usuário. |
| Mensagem malformada | Direto para a DLQ. |
| Redis fora do ar | Ignorado (cache *best-effort*). |

## 7. Segurança

- Senhas com **bcrypt**; nunca retornadas pela API.
- **JWT** assinado (expira em 8h); middleware em todas as rotas de vídeo.
- **Autorização por dono**: download e consulta checam `video.userId === token.sub` (outro usuário recebe "Acesso negado").
- Upload limitado a 500 MB (API e nginx).
- Containers rodam como usuário não-root; imagens multi-stage só com dependências de produção.
- Segredos via `Secret` do Kubernetes (em produção: Vault, Sealed Secrets ou o gerenciador do provedor de nuvem).

## 8. Observabilidade

- `/metrics` (Prometheus) nos dois serviços. Métricas de negócio:
  - `astra_videos_uploaded_total`, `astra_videos_processed_total`, `astra_videos_failed_total`
  - `astra_videos_retried_total`, `astra_videos_dead_lettered_total`
  - `astra_queue_messages{queue}`: profundidade da fila e da DLQ
  - `astra_processing_duration_seconds`: histograma (p50/p95)
  - `astra_http_requests_total{method,route,status}`
- O Prometheus descobre **todas** as réplicas do processor via DNS.
- **Grafana** sobe com o datasource e o dashboard *ASTRA — Processamento de Vídeos* já provisionados (réplicas, fila, processados, erros, DLQ, latência, HTTP, memória).
- **New Relic APM** opcional: basta definir `NEW_RELIC_LICENSE_KEY`.
- Logs estruturados em JSON (prontos para ELK/Loki).
- `/health` usado nas probes de readiness e liveness do Kubernetes.

## 9. Infraestrutura, CI/CD e testes

### Ambientes

| | Docker Compose (dev/demo) | Kubernetes (`k8s/`) |
|---|---|---|
| Subir | `docker compose up --build --scale processor-service=3` | `kubectl apply -k k8s/` |
| Frontend | http://localhost:8080 | NodePort 30080 |
| Escala | `--scale` manual | HPA (CPU) ou KEDA (fila) |

### Pipeline (`.github/workflows/ci.yml`)

```mermaid
flowchart LR
    A[push / PR] --> T1[Testes API<br/>build + jest + cobertura]
    A --> T2[Testes Processor<br/>build + jest + cobertura]
    A --> L[Validar infra<br/>kustomize + compose]
    T1 & T2 & L --> E[E2E em Kubernetes<br/>kind + kubectl apply -k<br/>+ smoke test]
    E -->|só na main| P[Publicar imagens<br/>GHCR :latest e :sha]
    P --> D[Deploy<br/>kubectl set image :sha<br/>se KUBE_CONFIG existir]
```

O job E2E sobe um cluster Kubernetes real dentro do GitHub Actions, aplica os mesmos manifestos de produção e roda `scripts/smoke-test.sh`. Esse script cadastra um usuário, envia 2 vídeos válidos e 1 inválido, espera o processamento paralelo, confere `CONCLUIDO, CONCLUIDO, ERRO` e baixa o zip.

### Testes automatizados

| Serviço | O que cobre |
|---|---|
| api-service | Cadastro, login, middleware JWT, upload, listagem, consulta com checagem de dono, rotas HTTP (supertest) |
| processor-service | Fluxo de status, erro + e-mail, retry com backoff, DLQ, mensagem malformada |

A cobertura mínima é aplicada pelo Jest (`coverageThreshold`): abaixo dela, o CI falha.

## 10. Limitações e próximos passos

1. Trocar o volume compartilhado por S3/MinIO, com URL pré-assinada no download.
2. Upload direto para o storage (URL pré-assinada), sem passar o arquivo pela API.
3. Notificações por WebSocket/SSE em vez de polling da lista.
4. Refresh token e rate limit no login.
5. Ler o status pelo Redis na listagem (hoje o cache é escrito no upload e a listagem lê do Postgres).
6. Migrations versionadas (TypeORM migrations) no lugar de `synchronize`.
7. Reprocessamento da DLQ pelo painel.
