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
  ├─ /api/avatar/session ▶ Anam (token de uso único, 5 min por sessão)
  ├─ Server Actions: pedido ─▶ Claude (roteiro + revisão, saída estruturada)
  │                  aprovar ─▶ HeyGen v3 (vídeo 9:16, Idempotency-Key)
  ├─ /api/webhooks/abacatepay (segredo + HMAC, confere valor) ─▶ pedido pago
  ├─ /api/webhooks/heygen (token HMAC na URL, relê o status) ─▶ vídeo pronto
  ├─ /api/orders/[id]/status (consulta externa no máx. a cada 10 s)
  └─ /api/health
        │
  D1 (SQLite, enam) · R2 (retratos, vídeos parados, vídeos prontos) · Rate Limiting (CHAT_LIMITER)
  request.cf.country ─▶ moeda local (câmbio do dia, cobrança em reais)
  Externos: Anthropic · Anam · HeyGen v3 · AbacatePay v2 (Modo Teste) · ExchangeRate-API
```

## Decisões

| # | Área | Decisão | Por quê |
|---|---|---|---|
| 1 | Hospedagem | **Cloudflare Workers** com **OpenNext 1.20.19** (Next 16.4.6) e Workers Paid | Pedido do dono do projeto. O plano grátis tem 10 ms de CPU por requisição, o que não basta para SSR. Esperar o Anthropic não conta CPU. |
| 2 | Cache Components | **Desligado** (`cacheComponents` e `partialPrefetching`) | Bugs abertos no adaptador: só o shell estático é servido, e as rotas `[id]` travam (#1225, #1518). As partes em `<Suspense>` continuam em streaming. |
| 3 | Banco | **D1** (`drizzle-orm/d1`), um cliente por binding, resolvido a cada uso; migrações versionadas em `drizzle/`, aplicadas pelo `wrangler d1 migrations apply`. Ordem do deploy: `check:deploy-env` → build → `db:migrate:remote` → deploy. Uma migração aditiva vai antes da publicação; a que remove uma coluna NOT NULL vai com o build já pronto, logo antes do deploy, e de preferência fora do horário da demo | O schema já era SQLite e passou sem mudar. Não há local na América do Sul: usamos `enam` e Smart Placement. Um build que falha não toca no D1. |
| 4 | Mídia | **R2**: retratos e vídeos parados da Anam e vídeos prontos da HeyGen são copiados para lá | Os links da Anam (1 h) e da HeyGen expiram. A cópia é em streaming (`FixedLengthStream`). |
| 5 | Avatar ao vivo | **Anam** (plano Explorer): rosto realista em tempo real, `llmId: CUSTOMER_CLIENT_V1`, vídeo 768×1152 | O Claude é o cérebro. Melhor latência medida (1,24 s), voz pt-BR e avatar a partir de foto em todos os planos. |
| 6 | Rostos da demo | Avatares de banco licenciados pela Anam; o id é trocável por `ANAM_AVATAR_<SLUG>` | A política de uso da Anam proíbe atribuir falas ao ator real. Por isso: nome inventado, selo "Avatar de IA" e, no produto, rostos sintéticos ou criadores com consentimento. |
| 7 | Reserva do avatar | Vídeo parado da mesma pessoa + `speechSynthesis` com voz pelo gênero + legenda | Sem chave, sem créditos ou com a conexão caída, a sala continua funcionando. |
| 8 | Custo do avatar | Sessão de no máx. 5 min, encerrada com 90 s sem conversa ou com a aba escondida; tetos por IP e por dia | A Anam cobra por segundo. |
| 9 | Moeda | Valor de verdade sempre em centavos de real; vitrine na moeda local por `request.cf.country`, com câmbio do dia (ExchangeRate-API, reserva BCE e tabela fixa) e troca manual. O câmbio fica 6 h em memória; vencido, responde na hora com o que tem e atualiza em segundo plano (`waitUntil`), sem promessa dividida entre requisições, e `region.ts` busca uma vez por requisição com `cache()` do React | Lojista de fora vê o preço aproximado. A cobrança é Pix em reais, e a tela diz isso. |
| 10 | Conversa | `POST /api/chat` em SSE, com Claude Opus 5.5, esforço baixo e ferramenta `mostrar_produto`; `ctx.waitUntil` para gravar o turno mesmo se o visitante sair | No Workers, trabalho pendente é cancelado na desconexão. |
| 11 | Abuso | Tetos diários globais e por IP (`cf-connecting-ip`, guardado só como HMAC com sal secreto; IPv6 conta pelo /64), mais o binding de Rate Limiting `CHAT_LIMITER` no `/api/chat` e na abertura da sessão ao vivo (12 por minuto por visitante, antes do teto diário). Avatares novos por foto têm teto próprio (`AVATAR_*`), e a cota da sessão ao vivo volta quando a Anam recusa. O teto por IP tem mensagem própria ("Limite desta rede atingido hoje nesta demo..."), porque quem testa na mesma rede divide o limite | O `x-forwarded-for` pode ser forjado atrás da Cloudflare, e um IPv6 sozinho troca de endereço à vontade. |
| 12 | Seed | `ensureSeeded`, conferido na primeira visita à home de cada instância do Worker (uma consulta por requisição, com `cache()` do React). Faz o seed só se faltar uma persona ou um rosto realista, e de novo quando a Anam é configurada | O site abre pronto, sem passo manual. |
| 13 | Avatar do criador | Foto + três consentimentos → `POST /v1/avatars` da Anam, voz pt-BR pelo gênero, retrato e vídeo parado copiados para o R2 | O criador entra na vitrine com o próprio rosto em tempo real. |

## Variáveis e bindings

| Nome | Tipo | Obrigatória |
|---|---|---|
| `DB` | binding D1 | sim |
| `MEDIA` | binding R2 | sim (rostos realistas e vídeos) |
| `CHAT_LIMITER` | binding de Rate Limiting (12 por minuto) | usado no `/api/chat` e na sessão ao vivo (sem ele, só vale o teto diário) |
| `APP_URL`, `MEDIA_PUBLIC_URL` | vars (wrangler.jsonc) | sim |
| `ANTHROPIC_API_KEY` | secret | sim |
| `ANAM_API_KEY` | secret | sim (avatar realista) |
| `ANAM_VOICE_FEMALE`, `ANAM_VOICE_MALE`, `ANAM_AVATAR_<SLUG>` | vars | opcional (senão: primeira voz pt-BR e rostos padrão) |
| `ABACATEPAY_API_KEY`, `ABACATEPAY_WEBHOOK_SECRET` | secrets | sim (pedidos) |
| `HEYGEN_API_KEY`, `HEYGEN_CALLBACK_SECRET` | secrets | para vídeos |
| `IP_HASH_SALT` | secret | sim (obrigatório em produção: sal do IP e cookie de dono do criador; sem ele, nenhum criador cadastrado aprova) |
| `CHAT_*`, `LIVE_*`, `SCRIPT_*`, `VIDEO_*`, `AVATAR_*`, `PLATFORM_FEE_BPS` | vars | opcional |

`GET /api/health` mostra o banco, as integrações configuradas (inclusive `heygenCallback` e `ipHashSalt`) e o país detectado.

**Atenção:** o `opennextjs-cloudflare build` embute os valores de `.env.local` no bundle. Por isso `pnpm run deploy` e `pnpm run upload` rodam antes `pnpm check:deploy-env` (não use `pnpm deploy`: é um comando do próprio pnpm para workspaces e não roda este script), que bloqueia o deploy se houver `.env`, `.env.local`, `.env.production` ou `.env.production.local` na pasta. Faça o deploy pelo Workers Builds (CI) ou de uma cópia sem esses arquivos. No Workers Builds, use como comando de deploy `pnpm db:migrate:remote && npx opennextjs-cloudflare deploy`: os comandos padrão não aplicam as migrações, e o código novo falha num banco antigo (ex.: a 0001 tira `orders.seller_email`, NOT NULL). Os segredos vão por `wrangler secret put`.

## Confiança e regras (o que aparece na tela)

- Selo "Avatar de IA" e "#publi" o tempo todo na sala e nos vídeos (CDC art. 36 e guia de influenciadores do CONAR, edição de maio de 2026).
- Consentimento específico e revogável para rosto e voz (LGPD art. 11, dado biométrico), com data e versão dos termos.
- A demo não tem login: quem cadastra um avatar recebe um cookie httpOnly assinado (HMAC) e só esse navegador aprova, recusa e muda a licença dele. Nos avatares de demonstração, qualquer visitante pode aprovar ou recusar pedidos, para testar o fluxo inteiro; a licença deles não muda.
- O criador aprova cada roteiro ou escolhe pré-aprovar os que passam na revisão automática; o roteiro barrado nunca vira vídeo. Também pode pausar a licença, e o avatar some da vitrine e da sala.
- O avatar só fala os fatos cadastrados do produto. Não promete saúde nem renda, e diz que é IA se perguntarem.
- Todo o histórico da conversa fica gravado (`chat_messages`) para auditoria do criador, inclusive a parte já falada de uma resposta que falhou no meio. O turno tem prazo próprio (`AbortSignal.timeout`, 25 s) dentro do `waitUntil`, e não segue `request.signal` (decisão 10).
- Limite conhecido: no modo Anam (`llmId: CUSTOMER_CLIENT_V1`), o texto que o avatar fala sai do navegador. Por isso o token da sessão é curto (1 min, uma sessão) e contado por IP. O próximo passo é a persona com o LLM no servidor da Anam.
- O TikTok Shop proíbe voz de IA em LIVE (regra dos EUA, maio de 2026). Por isso a sala ao vivo é no Avatara, e as lojas recebem vídeos identificados.

## Próximos passos

1. **Voz clonada do criador**, com consentimento gravado.
2. **Gêmeo digital do criador real.** Vídeo de consentimento gravado (como na HeyGen e na Anam), checagem de vivacidade e detecção de sósias.
3. **Repasse automático.** Subcontas e `splits` do Pix na AbacatePay, com extrato por uso (minutos e vendas).
4. **Cobrança em outras moedas.** Hoje a cobrança é Pix em reais. Para quem é de fora: cartão (Stripe), com o mesmo preço convertido.

## Fontes

- OpenNext na Cloudflare: https://opennext.js.org/cloudflare (bugs de Cache Components: github.com/opennextjs/opennextjs-cloudflare/issues/1225 e /1518)
- Limites do Workers e do D1: https://developers.cloudflare.com/workers/platform/limits/, https://developers.cloudflare.com/d1/platform/limits/
- Anam, termos e política de uso: https://anam.ai/terms-of-service, https://anam.ai/acceptable-use-policy
- Câmbio: https://www.exchangerate-api.com/docs/free, https://frankfurter.dev
- Anam: https://anam.ai/docs/javascript-sdk/examples/custom-llm, https://anam.ai/pricing, https://anam.ai/tools/latency-benchmark
- HeyGen LiveAvatar: https://docs.liveavatar.com/api-reference/full-mode/sessions/create-session-token
- HeyGen v3 (vídeo): https://developers.heygen.com/reference/create-video
- TikTok Shop e voz de IA em LIVE: https://www.socialmediatoday.com/news/tiktok-bans-ai-generated-voices-in-shopping-livestreams/822977/
- Avatar do Luo Yonghao (CNBC): https://www.nbclosangeles.com/news/business/money-report/ai-humans-in-china-just-proved-they-are-better-influencers-it-only-took-a-duo-7-hours-to-rake-in-more-than-7-million/3727949/
- TikTok Shop no Brasil, primeiro ano: https://newsroom.tiktok.com/tiktok-shop-cresce-102-vezes-em-seu-primeiro-ano-no-brasil?lang=pt-BR
- ElevenLabs, pagamentos a criadores de voz: https://elevenlabs.io/blog/22-million-earned-by-voice-creators-on-elevenlabs
- Criadores que monetizam no Brasil: https://startups.com.br/pesquisas/so-22-dos-creators-no-brasil-ganham-com-conteudo-diz-pesquisa/
- CONAR, guia de influenciadores com IA: https://propmark.com.br/digital/conar-atualiza-guia-de-publicidade-com-influenciadores-e-inclui-regras-sobre-ia/
