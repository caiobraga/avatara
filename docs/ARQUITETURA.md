# Arquitetura do Avatara

Decidido em 28/11/2026, para o Hack Brasil 2026 (entrega em 30/11). A pesquisa que
embasa cada decisão foi feita por quatro agentes em paralelo: avatares em tempo
real, avatares no navegador, mercado de live commerce e infraestrutura. As fontes
estão no fim do documento.

## Visão geral

```
Navegador (pt-BR, sem login)
  ├─ Vitrine, perfil, pedido, painel do criador (React Server Components)
  └─ Sala ao vivo
       ├─ Avatar 3D (TalkingHead + three.js) com leitura labial pt-BR
       ├─ Voz: speechSynthesis do aparelho · Ouvir: SpeechRecognition
       └─ SSE ◀── POST /api/chat
                    │
Vercel Functions (Node, Fluid compute)
  ├─ /api/chat ─────────▶ Claude (streaming, ferramenta mostrar_produto)
  ├─ Server Actions: pedido ─▶ Claude (roteiro + revisão, saída estruturada)
  │                  aprovar ─▶ HeyGen v3 (vídeo 9:16, Idempotency-Key)
  ├─ /api/webhooks/abacatepay (segredo + HMAC, confere valor) ─▶ pedido pago
  ├─ /api/webhooks/heygen (token HMAC na URL, relê o status) ─▶ vídeo pronto
  ├─ /api/orders/[id]/status (consulta externa no máx. a cada 10 s)
  └─ /api/health
        │
  Turso (libSQL) · Vercel Blob (vídeos permanentes)
  Externos: Anthropic · HeyGen v3 · AbacatePay v2 (Modo Teste)
Build: migrações (drizzle/) ─▶ seed idempotente ─▶ next build
```

## Decisões

| # | Área | Decisão | Por quê |
|---|---|---|---|
| 1 | Avatar ao vivo (padrão) | **TalkingHead 1.8.2 (MIT)** no navegador, modelo **MPFB (CC0)** comprimido de 36,8 MB para 3 MB | Único avatar 3D com leitura labial em português que é grátis, funciona sem chave e pode ser usado comercialmente. Visemas pt-BR vêm do próprio pacote. |
| 2 | Voz do avatar | `speechSynthesis` do aparelho, frase a frase; tempo das palavras estimado e recalibrado a cada frase | O navegador não expõe o áudio nem o tempo exato das palavras. Funciona em Chrome, Edge e Safari, com vozes femininas pt-BR escolhidas por qualidade. |
| 3 | Avatar ao vivo (premium, próximo passo) | **Anam** (`CUSTOMER_CLIENT_V1`, nosso Claude) | Menor latência medida (1,24 s), avatar a partir de foto em menos de 2 min em todos os planos, SDK atual (`@anam-ai/js-sdk` 4.29). HeyGen LiveAvatar é a alternativa. Ver "Próximos passos". |
| 4 | Diversidade de influenciadores | Um corpo base, com roupa, cabelo, fundo, voz e persona próprios, recoloridos por textura em tempo real | Sem modelos 3D comerciais livres de qualidade para cada pessoa. Retratos da vitrine gerados do próprio avatar. |
| 5 | Conversa | `POST /api/chat` em SSE. Claude Opus 5.5 com esforço baixo, prompt da persona em cache e ferramenta `mostrar_produto` com `enum` dos ids e `eager_input_streaming` | O avatar começa a falar na primeira frase pronta. O cartão do produto aparece quando o modelo chama a ferramenta. Fallback de recusa no servidor (`fallbacks: "default"`). |
| 6 | Roteiro de vídeo | Claude com saída estruturada (Zod), que também revisa: categorias proibidas, promessas enganosas, selo #publi | Uma chamada faz roteiro e compliance. Os dados do vendedor entram como dados, não como instruções. |
| 7 | Banco | **Turso** pela integração da Vercel (`TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`); SQLite local | O schema já é `sqlite-core`, sem migração de dialeto. O plano grátis não pausa como o Supabase, e as consultas vão por HTTP, sem pool. |
| 8 | Migrações | `drizzle/` versionado; `pnpm db:migrate` e `pnpm db:seed` rodam no build | O app sobe pronto, com os influenciadores, em qualquer banco vazio. O seed usa ids fixos e atualiza em vez de duplicar. |
| 9 | Trabalho assíncrono | Consulta pela página (no máx. a cada 10 s por pedido) e `callback_url` da HeyGen como empurrão | Sem fila nem worker para 48 h. Pedido "gerando" sem id de vídeo por 10 min vira falha. |
| 10 | Mídia | **Vercel Blob**: o vídeo da HeyGen é copiado quando fica pronto | O link da HeyGen é assinado e expira. Sem o token do Blob, o app segue com o link original e busca um novo a cada visualização. |
| 11 | Abuso e custo | Tetos diários globais e por IP (com hash e sal) para conversa, roteiro e vídeo; regra de rate limit no WAF da Vercel | A demo é pública e sem login. Cada chamada ao Claude e à HeyGen custa dinheiro. |
| 12 | Login | Nenhum na demo. Os avatares de demonstração não podem ser alterados pela demo pública | O júri precisa entrar direto. Num produto real: Clerk ou WorkOS. |
| 13 | Pagamentos | AbacatePay Pix no Modo Teste; o webhook confere o segredo, a assinatura HMAC e o valor pago | Em produção, o repasse ao criador usaria subcontas e `splits` do Pix. |

## Variáveis de ambiente

| Variável | Origem | Obrigatória |
|---|---|---|
| `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | Integração Turso na Vercel (automático) | sim, na Vercel |
| `ANTHROPIC_API_KEY` | Console da Anthropic | sim (conversa e roteiros) |
| `ABACATEPAY_API_KEY` | AbacatePay, chave do Modo Teste | sim (pedidos) |
| `ABACATEPAY_WEBHOOK_SECRET` | Você escolhe ao cadastrar o webhook | sim (pedidos) |
| `HEYGEN_API_KEY` | HeyGen, com créditos de API | para gerar vídeos |
| `HEYGEN_CALLBACK_SECRET` | Você escolhe | opcional |
| `BLOB_READ_WRITE_TOKEN` | Vercel Blob (automático ao conectar) | recomendado |
| `IP_HASH_SALT` | Você escolhe | recomendado |
| `CHAT_DAILY_LIMIT`, `CHAT_PER_IP_DAILY`, `SCRIPT_DAILY_LIMIT`, `SCRIPT_PER_IP_DAILY`, `VIDEO_DAILY_LIMIT`, `VIDEO_PER_IP_DAILY`, `PLATFORM_FEE_BPS` | Ajuste fino | opcional (padrões no código) |

`GET /api/health` mostra se o banco responde e quais integrações estão configuradas.

## Confiança e regras (o que aparece na tela)

- Selo "Avatar de IA" e "#publi" o tempo todo na sala e nos vídeos (CDC art. 36 e guia de influenciadores do CONAR, edição de maio de 2026).
- Consentimento específico e revogável para rosto e voz (LGPD art. 11, dado biométrico), com data e versão dos termos.
- O criador aprova cada roteiro. Também pode pausar a licença, e o avatar some da vitrine e da sala.
- O avatar só fala os fatos cadastrados do produto. Não promete saúde nem renda, e diz que é IA se perguntarem.
- Todo o histórico da conversa fica gravado (`chat_messages`) para auditoria do criador.
- O TikTok Shop proíbe voz de IA em LIVE (regra dos EUA, maio de 2026). Por isso a sala ao vivo é no Avatara, e as lojas recebem vídeos identificados.

## Próximos passos

1. **Avatar premium com a Anam.**
   1. Fazer o avatar a partir da foto do criador: `POST https://api.anam.ai/v1/avatars`.
   2. Gerar o token da sessão numa rota do servidor: `POST /v1/auth/session-token`, com `llmId: "CUSTOMER_CLIENT_V1"` e `languageCode: "pt"`.
   3. No navegador, `createClient(token)`, `streamToVideoElement(...)` e `talk(texto)` com a mesma `/api/chat`.
2. **Gêmeo digital do criador real.** Vídeo de consentimento gravado (como na HeyGen e na Anam), checagem de vivacidade e detecção de sósias.
3. **Repasse automático.** Subcontas e `splits` do Pix na AbacatePay, com extrato por uso (minutos e vendas).
4. **Voz com tempo exato.** TTS no servidor (Azure ou Google) com marcas de palavra, para sincronizar a boca perfeitamente.

## Fontes

- TalkingHead e licença do modelo MPFB (CC0): https://github.com/met4citizen/TalkingHead
- Anam: https://anam.ai/docs/javascript-sdk/examples/custom-llm, https://anam.ai/pricing, https://anam.ai/tools/latency-benchmark
- HeyGen LiveAvatar: https://docs.liveavatar.com/api-reference/full-mode/sessions/create-session-token
- HeyGen v3 (vídeo): https://developers.heygen.com/reference/create-video
- TikTok Shop e voz de IA em LIVE: https://www.socialmediatoday.com/news/tiktok-bans-ai-generated-voices-in-shopping-livestreams/822977/
- Avatar do Luo Yonghao (CNBC): https://www.nbclosangeles.com/news/business/money-report/ai-humans-in-china-just-proved-they-are-better-influencers-it-only-took-a-duo-7-hours-to-rake-in-more-than-7-million/3727949/
- TikTok Shop no Brasil, primeiro ano: https://newsroom.tiktok.com/tiktok-shop-cresce-102-vezes-em-seu-primeiro-ano-no-brasil?lang=pt-BR
- ElevenLabs, pagamentos a criadores de voz: https://elevenlabs.io/blog/22-million-earned-by-voice-creators-on-elevenlabs
- Criadores que monetizam no Brasil: https://startups.com.br/pesquisas/so-22-dos-creators-no-brasil-ganham-com-conteudo-diz-pesquisa/
- CONAR, guia de influenciadores com IA: https://propmark.com.br/digital/conar-atualiza-guia-de-publicidade-com-influenciadores-e-inclui-regras-sobre-ia/
- Vercel (duração de funções, Blob, WAF): https://vercel.com/docs/functions/configuring-functions/duration, https://vercel.com/docs/vercel-blob/usage-and-pricing, https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting
- Turso na Vercel: https://docs.turso.tech/integrations/vercel.md
