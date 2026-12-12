# Arquitetura do Avatara

Decidido em 28/11/2026 e revisto no mesmo dia (Cloudflare, avatar realista, moeda local), para o Hack Brasil 2026 (entrega em 30/11). A pesquisa que
embasa cada decisão foi feita por quatro agentes em paralelo: avatares em tempo
real, avatares no navegador, mercado de live commerce e infraestrutura. As fontes
estão no fim do documento.

## Visão geral

```
Navegador (sem login)
  ├─ Vitrine, perfil, pedido, painel do criador (React Server Components)
  └─ Sala ao vivo
       ├─ Avatar realista em tempo real (Anam, WebRTC): o texto do Claude entra
       │  em streaming e sai como fala com boca sincronizada
       ├─ Reserva: vídeo parado da mesma pessoa + voz do aparelho + legenda
       └─ SSE ◀── POST /api/chat          ◀── POST /api/avatar/session (token Anam)
                    │
Cloudflare Workers (Next.js 16 via OpenNext 1.20.19)
  ├─ /api/chat ─────────▶ Claude (streaming, ferramenta mostrar_produto, waitUntil)
  ├─ /api/avatar/session ▶ Anam (token de 2 min, até 3 sessões de até 5 min)
  ├─ /api/avatar/passthrough ▶ Anam (estúdio: a voz da pessoa move a boca do avatar)
  ├─ /api/consent/[token] ─▶ Whisper (Workers AI) confere a fala ─▶ R2 ─▶ Anam (avatar)
  ├─ /api/creators/[id]/outfits(/drafts) ─▶ FLUX.2 (Workers AI) ─▶ R2 ─▶ Anam (visual)
  ├─ /api/videos/… (estúdio: envio em partes de 8 MB) ─▶ R2
  ├─ Server Actions: pedido ─▶ Claude (roteiro + revisão, saída estruturada)
  │                  aprovar ─▶ pedido "gerando" (só a cota de vídeo, nada de fora)
  ├─ /api/orders/[id]/recording ─▶ Anam (token da sessão) · recebe o vídeo gravado ─▶ R2 ─▶ pronto
  ├─ /api/webhooks/abacatepay (segredo + HMAC, confere valor) ─▶ pedido pago
  ├─ /api/orders/[id]/status (consulta externa no máx. a cada 10 s)
  └─ /api/health
        │
  D1 (SQLite, enam) · R2 (retratos, vídeos parados, vídeos de consentimento, visuais, vídeos prontos e do estúdio)
  Rate Limiting (CHAT_LIMITER) · Workers AI (AI: Whisper no consentimento, FLUX.2 nos visuais)
  request.cf.country ─▶ moeda local (câmbio do dia, cobrança em reais)
  Externos: Anthropic · Anam · AbacatePay v2 (Modo Teste) · ExchangeRate-API
            · jsDelivr (WASM do MediaPipe, baixado pelo navegador no estúdio)
```

A lista completa das rotas está em [Rotas](#rotas).

## Rotas

Páginas (`src/app/**/page.tsx`) e rotas de API (`route.ts`). As mutações das páginas
(pedido, aprovação, licença, cadastro) são Server Actions (`src/app/actions.ts`).

| Rota | Métodos | Para quê |
|---|---|---|
| `/` | página | Vitrine dos avatares (`?nicho=` filtra) |
| `/avatares/[id]` | página | Perfil do criador e contratação de um vídeo |
| `/ao-vivo/[id]` | página | Sala ao vivo com o avatar |
| `/pedidos` | página | Pedidos feitos neste navegador |
| `/pedidos/[id]` | página | Pedido: Pix, roteiro, aprovação e gravação do vídeo |
| `/criador` | página | Painel do criador (`?id=`): roteiros, ganhos, pausar e revogar |
| `/criador/novo` | página | Cadastro de um criador |
| `/criador/consentimento/[token]` | página | Gravação do vídeo de consentimento (uso único, 24 h, QR code) |
| `/criador/gravar` | página | Estúdio (`?id=`; `&modo=roteiro` para o modo antigo) |
| `/conta` | página | Minha área: avatares, vídeos do estúdio e pedidos deste navegador |
| `/llms.txt`, `/llms-full.txt` | GET | O site em markdown para IAs, com os criadores de licença ativa |
| `/sitemap.xml`, `/robots.txt` | GET | `sitemap.ts` e `robots.ts` |
| `/api/chat` | POST | Conversa ao vivo em SSE (Claude) |
| `/api/avatar/session` | POST | Token da Anam para a sala ao vivo |
| `/api/avatar/passthrough` | POST | Token da Anam do estúdio (*audio passthrough*), só para o dono (ou qualquer um nos avatares de demonstração); mesma cota da sala ao vivo |
| `/api/consent/[token]` | POST | Recebe o vídeo de consentimento (multipart: `video`, `audio`, `frame`) |
| `/api/creators/[id]/outfits/drafts` | POST | Gera 3 opções de roupa com o FLUX.2 (cota `IMAGE_*`) |
| `/api/creators/[id]/outfits` | POST, DELETE | Cria um visual a partir de uma opção (cota `OUTFIT_*`) ou apaga um visual |
| `/api/media/image` | GET | Retrato do avatar (`avatars/` no R2) pelo próprio site, para o canvas do estúdio (o R2 público não manda CORS) |
| `/api/orders/[id]/recording` | POST, PUT, DELETE | Abre a gravação do vídeo do pedido, recebe o vídeo, desiste |
| `/api/orders/[id]/status` | GET | Estado do pedido (consulta externa no máx. a cada 10 s) |
| `/api/videos` | POST | Começa a guardar um vídeo exportado no estúdio |
| `/api/videos/[id]/parts` | PUT | Uma parte do vídeo (`?n=1, 2, …`) |
| `/api/videos/[id]/complete` | POST | Fecha o envio; o vídeo aparece em "Meus vídeos" |
| `/api/videos/[id]/file` | GET | O arquivo, com Range (`?download=1` baixa) |
| `/api/videos/[id]/thumb` | GET, PUT | A capa do vídeo |
| `/api/videos/[id]` | DELETE | Apaga o vídeo, a capa e o registro |
| `/api/webhooks/abacatepay` | POST | Webhook do Pix (segredo + HMAC) |
| `/api/health` | GET | Banco, migração e integrações configuradas |

## Decisões

| # | Área | Decisão | Por quê |
|---|---|---|---|
| 1 | Hospedagem | **Cloudflare Workers** com **OpenNext 1.20.19** (Next 16.4.6) e Workers Paid | Pedido do dono do projeto. O plano grátis tem 10 ms de CPU por requisição, o que não basta para SSR. Esperar o Anthropic não conta CPU. |
| 2 | Cache Components | **Desligado** (`cacheComponents` e `partialPrefetching`) | Bugs abertos no adaptador: só o shell estático é servido, e as rotas `[id]` travam (#1225, #1518). As partes em `<Suspense>` continuam em streaming. |
| 3 | Banco | **D1** (`drizzle-orm/d1`), um cliente por binding, resolvido a cada uso; migrações versionadas em `drizzle/`, aplicadas pelo `wrangler d1 migrations apply`. Ordem do deploy: `check:deploy-env` → build → `db:migrate:remote` → deploy. Uma migração aditiva vai antes da publicação; a que remove uma coluna NOT NULL vai com o build já pronto, logo antes do deploy, e de preferência fora do horário da demo | O schema já era SQLite e passou sem mudar. Não há local na América do Sul: usamos `enam` e Smart Placement. Um build que falha não toca no D1. |
| 4 | Mídia | **R2**: retratos e vídeos parados da Anam são copiados para lá, e os vídeos gravados vão direto para lá | Os links da Anam expiram em 1 h. A cópia é em streaming (`FixedLengthStream`). |
| 5 | Avatar ao vivo | **Anam** (plano Explorer): rosto realista em tempo real, `llmId: CUSTOMER_CLIENT_V1`, vídeo 768×1152 | O Claude é o cérebro. Melhor latência medida (1,24 s), voz pt-BR e avatar a partir de foto em todos os planos. |
| 6 | Rostos da demo | Avatares de banco licenciados pela Anam; o id é trocável por `ANAM_AVATAR_<SLUG>` | A política de uso da Anam proíbe atribuir falas ao ator real. Por isso: nome inventado, selo "Avatar de IA" e, no produto, rostos sintéticos ou criadores com consentimento. |
| 7 | Reserva do avatar | Vídeo parado da mesma pessoa + `speechSynthesis` com voz pelo gênero + legenda | Sem chave, sem créditos ou com a conexão caída, a sala continua funcionando. |
| 8 | Custo do avatar | Sessão de no máx. 5 min, encerrada com 90 s sem conversa ou com a aba escondida; tetos por IP e por dia | A Anam cobra por segundo. |
| 9 | Moeda | Valor de verdade sempre em centavos de real; vitrine na moeda local por `request.cf.country`, com câmbio do dia (ExchangeRate-API, reserva BCE e tabela fixa) e troca manual. O câmbio fica 6 h em memória; vencido, responde na hora com o que tem e atualiza em segundo plano (`waitUntil`), sem promessa dividida entre requisições, e `region.ts` busca uma vez por requisição com `cache()` do React | Lojista de fora vê o preço aproximado. A cobrança é Pix em reais, e a tela diz isso. |
| 10 | Conversa | `POST /api/chat` em SSE, com Claude Opus 5.5, esforço baixo e ferramenta `mostrar_produto`; `ctx.waitUntil` para gravar o turno mesmo se o visitante sair | No Workers, trabalho pendente é cancelado na desconexão. |
| 11 | Abuso | Tetos diários globais e por IP (`cf-connecting-ip`, guardado só como HMAC com sal secreto; IPv6 conta pelo /64), mais o binding de Rate Limiting `CHAT_LIMITER` no `/api/chat` e na abertura da sessão ao vivo (12 por minuto por visitante, antes do teto diário). Avatares novos por foto têm teto próprio (`AVATAR_*`), e a cota da sessão ao vivo volta quando a Anam recusa. O teto por IP tem mensagem própria ("Limite desta rede atingido hoje nesta demo..."), porque quem testa na mesma rede divide o limite | O `x-forwarded-for` pode ser forjado atrás da Cloudflare, e um IPv6 sozinho troca de endereço à vontade. |
| 12 | Seed | `ensureSeeded`, conferido na primeira visita à home de cada instância do Worker (uma consulta por requisição, com `cache()` do React). Faz o seed só se faltar uma persona ou um rosto realista, e de novo quando a Anam é configurada | O site abre pronto, sem passo manual. |
| 13 | Consentimento | **Vídeo de consentimento** (`lib/consent.ts`): o cadastro fica `pending` e fora da vitrine; link de uso único (24 h, só o hash do token no banco) com QR code; de 20 a 75 s lendo nome completo, "autorizo" e um código de 6 dígitos, e depois um texto livre de produto; o Whisper (`@cf/openai/whisper-large-v3-turbo`) confere a fala; um quadro do vídeo, tirado no navegador, vira a foto do avatar realista (Anam) | A Anam não pede consentimento para avatar de foto. Tirar a foto do próprio vídeo liga o rosto do avatar à gravação de quem consentiu, sem comparar rostos (o servidor não prova essa ligação: ver os limites conhecidos). O código impede reaproveitar um vídeo antigo. Fala que não bate: nada é guardado e abre um link novo. Sem Workers AI: o vídeo fica em `review`, para conferir à mão. |
| 14 | Revogação | **Revogar ≠ pausar.** Revogar apaga o avatar na Anam (`DELETE /v1/avatars/{id}`), a foto, o vídeo parado e os vídeos de consentimento no R2, os visuais (`creator_outfits`: o avatar de cada um na Anam, as imagens no R2 e as opções em `outfit-drafts/`) e os vídeos do estúdio (`studio_videos`), e recusa os pedidos esperando aprovação. Fica o registro com as datas | A Anam não tem endpoint de revogação, só de apagar. LGPD art. 8, § 5º (revogação a qualquer momento) e art. 11 (dado biométrico). Os vídeos já entregues ficam com os vendedores, e a tela diz isso. |
| 15 | Vídeo de produto | **Gravado pelo avatar da Anam no navegador** (`lib/recording.ts`, `components/OrderRecorder.tsx`), sem gerador de vídeo de fora (a HeyGen saiu em 29/11). Aprovar só cobra a cota de vídeo e põe o pedido em `generating`. Na página do pedido, "Gravar o vídeo agora" chama `POST /api/orders/[id]/recording`: compare-and-set em `recording_started_at` (uma aba por vez; uma reserva com mais de 3 min sem envio caduca), no máx. 3 sessões por aprovação (`recording_claims`, depois `failed`), e devolve o token da sessão, um token de envio (só o hash no banco) e o roteiro. O navegador abre a sessão (`client.stream()`), desenha o vídeo num canvas 720×1280 (recorte 9:16 do 768×1152 da Anam) com o selo "Avatar de IA · #publi", grava canvas + áudio do avatar com `MediaRecorder` (MP4 se o navegador grava MP4, senão WebM), manda o roteiro pelo `createTalkMessageStream` e para no `endOfSpeech` com 0,7 s de silêncio no áudio. O `PUT` confere o token, grava `videos/<pedido>-v<n>.<ext>` e a capa no R2 e marca `ready` | O mesmo rosto da sala ao vivo e do consentimento, sem fornecedor novo nem chave nova. Custo: a sessão da Anam por segundo, coberta pela cota de vídeo da aprovação. Limites: alguém precisa estar com a aba aberta e na frente (em segundo plano o canvas trava, e a gravação para); a voz é a voz pt-BR padrão da Anam. |
| 16 | Plano reduzido | O próprio criador pede vídeos do avatar dele por `SELF_USE_PRICE_CENTS` (R$ 19,90, nunca acima do preço dele), com `orders.self_use`: tudo fica com a plataforma, sem repasse, e o vídeo é gravado logo após o Pix. Só o navegador que cadastrou o avatar (cookie assinado, `app/criador/access.ts`) vê e usa | O mesmo fluxo de pedido (roteiro, revisão, Pix, gravação), sem um sistema de assinatura. Os pedidos de uso próprio não contam como ganho nem como pedido a aprovar. |

## Variáveis e bindings

| Nome | Tipo | Obrigatória |
|---|---|---|
| `DB` | binding D1 | sim |
| `MEDIA` | binding R2 | sim (rostos realistas e vídeos) |
| `CHAT_LIMITER` | binding de Rate Limiting (12 por minuto) | usado no `/api/chat` e na sessão ao vivo (sem ele, só vale o teto diário) |
| `APP_URL`, `MEDIA_PUBLIC_URL` | vars (wrangler.jsonc) | sim |
| `ANTHROPIC_API_KEY` | secret | sim (ou `ANTHROPIC_AUTH_TOKEN`, que o SDK também aceita) |
| `ANAM_API_KEY` | secret | sim (avatar realista, ao vivo e nos vídeos) |
| `ANAM_VOICE_FEMALE`, `ANAM_VOICE_MALE`, `ANAM_AVATAR_<SLUG>` | vars | opcional (senão: primeira voz pt-BR e rostos padrão) |
| `AI` | binding Workers AI | sim (Whisper confere o vídeo de consentimento; sem ele, o vídeo fica para conferir à mão. FLUX.2 [klein] gera as roupas dos visuais) |
| `ABACATEPAY_API_KEY`, `ABACATEPAY_WEBHOOK_SECRET` | secrets | sim (pedidos) |
| `IP_HASH_SALT` | secret | sim (obrigatório em produção: sal do IP e chave dos cookies de dono do criador, dos pedidos e dos vídeos do estúdio; sem ele, nenhum criador cadastrado aprova) |
| `CHAT_*`, `LIVE_*`, `SCRIPT_*`, `VIDEO_*`, `AVATAR_*`, `IMAGE_*`, `OUTFIT_*`, `PLATFORM_FEE_BPS` | vars | opcional (tetos diários `*_DAILY_LIMIT` e `*_PER_IP_DAILY`; padrões em `lib/guard.ts`) |

Serviços externos: Anthropic (Claude), Anam (avatar), AbacatePay v2 (Pix), ExchangeRate-API e, de reserva, Frankfurter (BCE) para o câmbio, Workers AI (binding `AI`: Whisper e FLUX.2) e jsDelivr (o navegador baixa de lá o WASM do `@mediapipe/tasks-vision`; os modelos ficam em `public/studio/`).

`GET /api/health` mostra se o banco responde e tem a última migração deste build (senão, 503), quais segredos e vars estão definidos (`anthropic`, `abacatepay`, `abacatepayWebhook`, `anam`, `media`, `ipHashSalt`, sem os valores) e o país detectado. Não confere os bindings `AI` e `MEDIA`.

**Atenção:** o `opennextjs-cloudflare build` embute os valores de `.env.local` no bundle. Por isso `pnpm run deploy` e `pnpm run upload` rodam antes `pnpm check:deploy-env` (não use `pnpm deploy`: é um comando do próprio pnpm para workspaces e não roda este script), que bloqueia o deploy se houver `.env`, `.env.local`, `.env.production` ou `.env.production.local` na pasta. Faça o deploy pelo Workers Builds (CI) ou de uma cópia sem esses arquivos. No Workers Builds, use como comando de build `npx opennextjs-cloudflare build` e como comando de deploy `pnpm db:migrate:remote && npx opennextjs-cloudflare deploy`: os comandos padrão não aplicam as migrações, e o código novo falha num banco antigo (ex.: a 0001 tira `orders.seller_email`, NOT NULL). Os segredos vão por `wrangler secret put`.

## Confiança e regras (o que aparece na tela)

- Selo "Avatar de IA" e "#publi" o tempo todo na sala e nos vídeos (CDC art. 36 e guia de influenciadores do CONAR, edição de maio de 2026).
- Consentimento específico e revogável para rosto e voz (LGPD art. 11, dado biométrico), com data e versão dos termos, gravado em vídeo pela própria pessoa (decisão 13).
- A demo não tem login: quem cadastra um avatar recebe um cookie httpOnly assinado (HMAC) e só esse navegador aprova, recusa e muda a licença dele. Nos avatares de demonstração, qualquer visitante pode aprovar ou recusar pedidos, para testar o fluxo inteiro; a licença deles não muda.
- O criador aprova cada roteiro ou escolhe pré-aprovar os que passam na revisão automática; o roteiro barrado nunca vira vídeo. Também pode pausar a licença, e o avatar some da vitrine e da sala, ou revogá-la, e o rosto é apagado (decisão 14).
- O avatar só fala os fatos cadastrados do produto. Não promete saúde nem renda, e diz que é IA se perguntarem.
- Todo o histórico da conversa fica gravado (`chat_messages`) para auditoria do criador, inclusive a parte já falada de uma resposta que falhou no meio. O turno tem prazo próprio (`AbortSignal.timeout`, 25 s) dentro do `waitUntil`, e não segue `request.signal` (decisão 10).
- Limite conhecido: no modo Anam (`llmId: CUSTOMER_CLIENT_V1`), o texto que o avatar fala sai do navegador, na sala ao vivo e na gravação do vídeo do pedido (o navegador recebe o roteiro e o manda pelo `createTalkMessageStream`). O servidor não impõe o roteiro aprovado ao que o avatar fala: alguém que mexa no navegador pode fazê-lo falar outro texto com aquele token. Por isso o token da sessão é curto (vale 2 min e abre até 3 sessões, de até 5 min cada; o SDK tenta abrir a sessão até 3 vezes com o mesmo token) e contado por IP. O próximo passo é a fala comandada pelo servidor (a persona com o LLM no servidor da Anam, e o roteiro mandado do servidor).
- Limite conhecido: o Whisper confere o nome, a autorização e o código falados, mas a foto que vira o avatar é um quadro que o navegador tira do vídeo e manda à parte (campo `frame`, e o áudio também pode vir à parte). O servidor não prova que esse rosto é o de quem falou. O próximo passo é comparar os rostos no servidor: o do quadro com o do próprio vídeo, além da checagem mais forte do próximo passo 2.
- O TikTok Shop proíbe voz de IA em LIVE (regra dos EUA, maio de 2026). Por isso a sala ao vivo é no Avatara, e as lojas recebem vídeos identificados.

## Próximos passos

1. **Voz do próprio criador fora do estúdio.** No estúdio (`/criador/gravar`), o avatar já fala com a voz da própria pessoa, ao vivo, pelo *audio passthrough* da Anam. A sala ao vivo e os vídeos de pedido ainda usam uma voz pt-BR padrão; a voz clonada (com consentimento gravado) viria do mesmo vídeo de consentimento.
2. **Checagem mais forte do vídeo.** Comparar o rosto com um documento (ou o AWS Rekognition `CompareFaces`), prova de vivacidade contra gravação de tela e deepfake, detecção de sósias e famosos, e uma fila de revisão para os vídeos em `review`.
3. **Bucket privado para os vídeos de consentimento.** Hoje ficam no mesmo R2, com chave aleatória e sem URL pública salva, mas o bucket tem a URL `r2.dev` ligada. Dado biométrico vai para um bucket só dele, sem acesso público.
4. **Gravação no servidor.** Hoje o vídeo é gravado na aba de quem abre o pedido. Um navegador sem tela no servidor (ex.: Cloudflare Browser Rendering) gravaria sozinho logo após a aprovação. Antes de vender os vídeos, confirmar nos termos da Anam que gravar a sessão para uso comercial é permitido.
5. **Pipeline de vídeo próprio.** Voz clonada + lip-sync de código aberto (LatentSync, MuseTalk) numa GPU alugada, para não depender da sessão ao vivo. Conferir a licença dos pesos: vários são só para uso não comercial.
6. **Repasse automático.** Subcontas e `splits` do Pix na AbacatePay, com extrato por uso (minutos e vendas).
7. **Cobrança em outras moedas.** Hoje a cobrança é Pix em reais. Para quem é de fora: cartão (Stripe), com o mesmo preço convertido.

## Fontes

- OpenNext na Cloudflare: https://opennext.js.org/cloudflare (bugs de Cache Components: github.com/opennextjs/opennextjs-cloudflare/issues/1225 e /1518)
- Limites do Workers e do D1: https://developers.cloudflare.com/workers/platform/limits/, https://developers.cloudflare.com/d1/platform/limits/
- Anam, termos e política de uso: https://anam.ai/terms-of-service, https://anam.ai/acceptable-use-policy
- Câmbio: https://www.exchangerate-api.com/docs/free, https://frankfurter.dev
- Anam: https://anam.ai/docs/javascript-sdk/examples/custom-llm, https://anam.ai/pricing, https://anam.ai/tools/latency-benchmark
- MediaRecorder e captureStream (gravação no navegador): https://developer.mozilla.org/docs/Web/API/MediaRecorder, https://developer.mozilla.org/docs/Web/API/HTMLCanvasElement/captureStream
- Anam, apagar avatar: https://anam.ai/docs/api-reference/avatars/delete-avatar
- Workers AI, Whisper: https://developers.cloudflare.com/workers-ai/models/whisper-large-v3-turbo/
- TikTok Shop e voz de IA em LIVE: https://www.socialmediatoday.com/news/tiktok-bans-ai-generated-voices-in-shopping-livestreams/822977/
- Avatar do Luo Yonghao (CNBC): https://www.nbclosangeles.com/news/business/money-report/ai-humans-in-china-just-proved-they-are-better-influencers-it-only-took-a-duo-7-hours-to-rake-in-more-than-7-million/3727949/
- TikTok Shop no Brasil, primeiro ano: https://newsroom.tiktok.com/tiktok-shop-cresce-102-vezes-em-seu-primeiro-ano-no-brasil?lang=pt-BR
- ElevenLabs, pagamentos a criadores de voz: https://elevenlabs.io/blog/22-million-earned-by-voice-creators-on-elevenlabs
- Criadores que monetizam no Brasil: https://startups.com.br/pesquisas/so-22-dos-creators-no-brasil-ganham-com-conteudo-diz-pesquisa/
- CONAR, guia de influenciadores com IA: https://propmark.com.br/digital/conar-atualiza-guia-de-publicidade-com-influenciadores-e-inclui-regras-sobre-ia/
