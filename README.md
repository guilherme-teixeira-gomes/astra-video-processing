# ASTRA — Sistema de Processamento de Vídeos

Hackathon FIAP X. Refatoração do protótipo monolítico para uma arquitetura de
microsserviços escalável em Node.js/TypeScript.

O usuário envia vídeos e o sistema extrai os frames (1 por segundo) com FFmpeg e
entrega um `.zip` com as imagens. Vários vídeos são processados em paralelo, sem
perder requisições em picos.

📄 **[Documentação da arquitetura](docs/arquitetura.md)** · 🗄️ **[Script do banco](docs/init.sql)** · ☸️ **[Manifestos Kubernetes](k8s/)**

## Arquitetura

```
  Frontend (React + nginx /api)
        |
        v
  API Service ──publica──>  RabbitMQ  ──consome──>  Processor Service (N réplicas)
   |   |   |        (fila durável + DLQ)               |        |        |
  PG Redis /data                                    FFmpeg   /data   e-mail (erro)
   ^                                                   |
   └────────────────── atualiza status ────────────────┘

  Prometheus + Grafana  <── /metrics            New Relic APM (opcional)
```

- **API Service**: autenticação (JWT + bcrypt), upload, listagem de status e download. Postgres + Redis.
- **Processor Service**: consome a fila, processa com FFmpeg, gera o zip e notifica erros por e-mail. Escala por réplicas.
- **RabbitMQ**: fila durável com *publisher confirms*, ack manual, retry com backoff e DLQ. Nenhuma requisição se perde.
- **PostgreSQL**: persistência. **Redis**: cache de status.
- **Prometheus + Grafana**: dashboard pronto. **Mailpit**: caixa de entrada dos e-mails de erro.

Diagramas, decisões e cenários de falha: [docs/arquitetura.md](docs/arquitetura.md).

## Como rodar — Docker Compose

```bash
docker compose up --build --scale processor-service=3
```

| Serviço | URL |
|---|---|
| Frontend | http://localhost:8080 |
| API | http://localhost:3000 (ou via frontend em `/api`) |
| RabbitMQ (painel) | http://localhost:15682 (guest/guest) |
| Mailpit (e-mails de erro) | http://localhost:8025 |
| Prometheus | http://localhost:9090 |
| Grafana | http://localhost:3001 (admin/admin), dashboard *ASTRA* |

## Como rodar — Kubernetes (kind)

```bash
kind create cluster --name astra --config k8s/kind-config.yaml

# imagens locais (ou use as publicadas no GHCR pelo CI)
for s in api-service processor-service; do docker build -t ghcr.io/guilherme-teixeira-gomes/astra-$s:latest services/$s; done
docker build -t ghcr.io/guilherme-teixeira-gomes/astra-frontend:latest frontend
for s in api-service processor-service frontend; do kind load docker-image --name astra ghcr.io/guilherme-teixeira-gomes/astra-$s:latest; done

kubectl apply -k k8s/
kubectl -n astra get pods -w
```

Frontend em http://localhost:30080. Para o HPA funcionar no kind, instale o metrics-server:

```bash
kubectl apply -f https://github.com/kubernetes-sigs/metrics-server/releases/latest/download/components.yaml
kubectl -n kube-system patch deploy metrics-server --type=json \
  -p='[{"op":"add","path":"/spec/template/spec/containers/0/args/-","value":"--kubelet-insecure-tls"}]'
```

Para escalar pela fila em vez da CPU, use o KEDA: [k8s/keda-scaledobject.yaml](k8s/keda-scaledobject.yaml).

## Fluxo de uso

1. Acesse o frontend e crie uma conta (e-mail + senha).
2. Faça login.
3. Envie um ou vários vídeos (arraste ou selecione). Há exemplos em `samples/`.
4. Acompanhe o status na lista, que se atualiza sozinha: Na fila → Processando → Concluído.
5. Baixe o `.zip` com os frames. Em caso de erro, o motivo aparece na lista e um e-mail é enviado (veja no Mailpit).

## Requisitos atendidos

| Requisito | Como |
|-----------|------|
| Processar vários vídeos ao mesmo tempo | N réplicas do Processor consumindo a fila (`prefetch=1`) |
| Não perder requisição em picos | Fila durável, mensagens persistentes, publisher confirms, ack manual, retry + DLQ |
| Proteção por usuário e senha | JWT + bcrypt; cada usuário só vê e baixa os próprios vídeos |
| Listagem de status por usuário | `GET /videos` + tela com atualização automática |
| Notificação de erro | E-mail (nodemailer → SMTP/Mailpit) |
| Persistência | PostgreSQL + volumes persistentes |
| Escalabilidade | Kubernetes com HPA (e KEDA opcional); serviços stateless |
| Versionamento | GitHub |
| Testes | Jest (unitários + integração) com cobertura mínima + smoke test E2E |
| CI/CD | GitHub Actions: testes → E2E em cluster kind → imagens no GHCR → deploy |
| Monitoramento | Prometheus + Grafana (dashboard provisionado) + New Relic opcional |

## Testes

```bash
cd services/api-service && npm ci && npm run test:coverage
cd services/processor-service && npm ci && npm run test:coverage

# ponta a ponta, com o ambiente rodando
./scripts/smoke-test.sh http://localhost:8080/api     # compose
./scripts/smoke-test.sh http://localhost:30080/api    # kind
```

## Estrutura

```
astra/
├── services/
│   ├── api-service/          API REST (auth, upload, status, download)
│   └── processor-service/    Worker FFmpeg (consome a fila, retry/DLQ)
├── frontend/                 Interface web (React) + nginx (proxy /api)
├── k8s/                      Manifestos Kubernetes (kustomize), HPA, KEDA
├── monitoring/               Prometheus + Grafana (datasource e dashboard)
├── docs/                     Arquitetura e script do banco (init.sql)
├── scripts/smoke-test.sh     Teste E2E usado no CI
├── samples/                  Vídeos de exemplo (válido e inválido)
├── .github/workflows/        CI/CD
└── docker-compose.yml        Ambiente local completo
```
