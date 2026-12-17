# Roteiro do vídeo de apresentação (≈ 6–7 min)

> O vídeo é gerado automaticamente a partir deste roteiro: veja [`apresentacao/`](../apresentacao/README.md).
> O texto exato de cada fala, usado na geração da voz, está em `apresentacao/narracao/`.

O texto em **Narração** é para ser lido ou gerado em voz. A coluna **Tela** diz o que aparece.
Ritmo de referência: ~140 palavras por minuto.

---

## 1. Abertura (0:00 – 0:40)

**Tela:** logo ASTRA → título "Sistema de Processamento de Vídeos — FIAP X"

**Narração:**
> Olá! Este é o ASTRA, a nossa solução para o hackathon da FIAP X.
> A FIAP X tinha um protótipo que recebia um vídeo, extraía as imagens e devolvia um arquivo zip. Os investidores gostaram, mas o protótipo era um monólito: sem login, sem banco de dados, sem fila e sem testes. Se dez pessoas mandassem vídeo ao mesmo tempo, ele travava, e um erro no meio do caminho fazia o vídeo se perder.
> Nos próximos minutos vou mostrar a arquitetura que construímos, a documentação e o sistema funcionando.

## 2. Requisitos (0:40 – 1:30)

**Tela:** tabela "Requisitos atendidos" do README

**Narração:**
> Os requisitos eram: processar vários vídeos ao mesmo tempo, não perder nenhuma requisição em picos, proteger o sistema com usuário e senha, listar o status dos vídeos de cada usuário e avisar o usuário quando algo der errado.
> Do lado técnico: persistir os dados, ter uma arquitetura que escale, versionar no GitHub, ter testes e ter CI/CD.
> Esta tabela, que está no README, mostra como cada um desses pontos foi atendido. Vou passar por todos eles.

## 3. Arquitetura (1:30 – 3:45)

**Tela:** diagrama de componentes de `docs/arquitetura.md`

**Narração:**
> A ideia central é separar quem **recebe** o vídeo de quem **processa** o vídeo.
> O usuário acessa o frontend, que conversa com o **API Service**. A API cuida do login com JWT e senha criptografada com bcrypt, salva o vídeo, grava os dados no PostgreSQL e publica uma mensagem no **RabbitMQ**. Ela responde na hora: "seu vídeo está na fila". A API nunca processa vídeo, então continua rápida mesmo num pico.
> Do outro lado da fila estão os **Processor Services**, quantas réplicas a gente quiser. Cada réplica pega um vídeo por vez, extrai um frame por segundo com o FFmpeg, gera o zip e atualiza o status no banco. Se o vídeo for inválido, o status vira "erro" e o usuário recebe um e-mail.
> Por que RabbitMQ? Porque o nosso caso é uma fila de trabalho: cada vídeo precisa ser processado uma única vez, por qualquer worker disponível. O RabbitMQ entrega isso nativamente, com confirmação de leitura, controle de quantas mensagens cada worker pega e fila de mensagens mortas.

**Tela:** tabela "Resiliência" (seção 6)

> E como garantimos que nenhuma requisição se perde? Em camadas. A fila é durável e as mensagens são persistentes, então sobrevivem a um restart do RabbitMQ. A API só responde "ok" depois que o broker confirma que gravou a mensagem. O worker só confirma a mensagem depois de terminar o vídeo: se ele cair no meio, outra réplica assume. Se o banco ficar fora do ar, a mensagem é tentada de novo três vezes, com espera crescente, e depois vai para uma fila de mensagens mortas, a DLQ. Ela nunca é descartada. A gente testou isso derrubando o Postgres de propósito.

**Tela:** diagrama de sequência

> Este é o fluxo completo de um vídeo: na fila, processando, e concluído ou erro.

## 4. Infraestrutura, CI/CD e qualidade (3:45 – 5:00)

**Tela:** pasta `k8s/` → `processor-service.yaml` (HPA) → pipeline no GitHub Actions

**Narração:**
> Tudo roda em containers. Para desenvolvimento, temos um Docker Compose que sobe o ambiente inteiro com um comando. Para produção, temos manifestos Kubernetes: PostgreSQL e RabbitMQ com volume persistente, e a API e o processor com autoscaling horizontal. Quando a CPU sobe, o Kubernetes cria mais réplicas do processor. Também deixamos pronta uma opção com KEDA, que escala pelo tamanho da fila.
> No GitHub Actions, a cada push rodamos os testes dos dois serviços, com cobertura mínima que quebra o build. Depois o pipeline sobe um **cluster Kubernetes de verdade** dentro do CI, faz o deploy com os mesmos manifestos de produção e roda um teste de ponta a ponta: cadastra um usuário, envia três vídeos, espera o processamento e baixa o zip. Só se tudo passar, as imagens são publicadas no GitHub Container Registry e o deploy acontece.

## 5. Demonstração (5:00 – 8:15)

**Tela:** terminal → `docker compose up --build --scale processor-service=3` (ou pods no k8s)

> Vamos ver funcionando. Subi o ambiente com três réplicas do processor.

**Tela:** frontend → criar conta → login

> Crio uma conta, faço login...

**Tela:** selecionar 3 vídeos (2 válidos + `video-invalido.mp4`) → Enviar

> ...e envio três vídeos de uma vez, sendo que um deles está corrompido de propósito.

**Tela:** lista atualizando: Na fila → Processando → Concluído / Erro

> A lista se atualiza sozinha. Os vídeos válidos são processados em paralelo, cada um numa réplica, e o corrompido aparece como erro, com uma mensagem clara.

**Tela:** baixar .zip → abrir → frames

> Baixo o zip, e aqui estão os frames extraídos, um por segundo.

**Tela:** Mailpit (localhost:8025) → e-mail de erro

> O usuário também recebeu um e-mail avisando da falha.

**Tela:** RabbitMQ (localhost:15682) → filas `video.process` e `video.process.dlq`

> No painel do RabbitMQ vemos a fila principal e a fila de mensagens mortas.

**Tela:** Grafana (localhost:3001) → dashboard ASTRA

> E no Grafana, que já sobe configurado, acompanhamos as réplicas ativas, o tamanho da fila, os vídeos processados, os erros e o tempo de processamento.

**Tela (opcional):** `kubectl -n astra get pods,hpa`

> O mesmo sistema rodando no Kubernetes, com o autoscaler monitorando a CPU.

## 6. Encerramento (8:15 – 8:45)

**Tela:** seção "Próximos passos" → logo

**Narração:**
> Para resumir: saímos de um monólito frágil para microsserviços que processam vários vídeos em paralelo, não perdem requisições, escalam sozinhos, são testados e monitorados, e chegam à produção por um pipeline automatizado.
> Como próximos passos, levaríamos o armazenamento para o S3 e trocaríamos a atualização da lista por notificações em tempo real.
> O código e a documentação estão no GitHub. Obrigado!
