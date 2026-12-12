# Avatara

**Live commerce com avatares de criadores.** O criador licencia o próprio avatar de
IA. O público conversa ao vivo, em português, com um avatar realista e vê os
produtos na tela. Lojistas do TikTok Shop, da Shopee e do Mercado Livre contratam
vídeos. Cada uso é aprovado pelo criador (um a um, ou pré-aprovado quando o roteiro passa na revisão), identificado como IA e pago no Pix.

> Projeto do Hack Brasil 2026, trilha **Cultura & economia criativa**: uma forma
> nova de remunerar quem cria. Arquitetura e pesquisa: [docs/ARQUITETURA.md](docs/ARQUITETURA.md).

**Demo:** https://avatara.caiotagb.workers.dev

## O que dá para fazer

- **Conversar ao vivo com um avatar realista** (`/ao-vivo/[id]`):
  - rosto e voz em tempo real (Anam), com o Claude como cérebro;
  - legenda, cartão de produto que aparece na hora e chat por texto ou microfone;
  - sem chave ou sem créditos, a sala segue com o vídeo parado da mesma pessoa, voz do aparelho e legenda.
- **Contratar um vídeo** (`/avatares/[id]`):
  - a IA escreve o roteiro no jeito do criador e barra produtos proibidos e promessas enganosas;
  - o pagamento é por Pix (AbacatePay, Modo Teste);
  - o criador aprova (ou pré-aprova os roteiros que passam na revisão);
  - na página do pedido, o avatar realista (Anam) fala o roteiro e o navegador grava o vídeo vertical (9:16, com o selo "Avatar de IA · #publi"), que vai para o R2. Sem gerador de vídeo de fora.
- **Ser criador** (`/criador`): licenciar o avatar com um **vídeo de consentimento**,
  aprovar ou recusar roteiros, ver os ganhos (80% de cada vídeo), pausar e revogar a licença:
  - a própria pessoa grava no navegador, de 20 a 75 s: lê o nome, a autorização e um código aleatório, e depois fala um texto de produto do seu jeito;
  - o link vale uma vez e por 24 h, e abre no celular por QR code;
  - o Whisper (Workers AI) confere a fala, e uma imagem do vídeo, tirada no navegador, vira o avatar realista (Anam), ao vivo e nos vídeos de produto (o servidor ainda não confere se esse rosto é o de quem falou: veja os limites em `docs/ARQUITETURA.md`);
  - revogar apaga o rosto (Anam e R2) e recusa os pedidos pendentes.
- **Usar o próprio avatar** (plano reduzido): no painel, o criador pede vídeos do avatar dele
  por R$ 19,90 cada (ou o preço dele, se for menor), sem repasse e sem aprovação: o vídeo é gravado logo após o Pix.
- **Minha área** (`/conta`, no menu): sem login, mostra o que este navegador guardou: os avatares que ele cadastrou (licença, painel e "Gravar apresentação"), um atalho para testar a gravação com um avatar de demonstração e os últimos pedidos.
- **Estúdio** (`/criador/gravar?id=…`, pela Minha área ou pelo painel): gravar a tela com a própria voz e o avatar no canto.
  - "Ligar o avatar e o microfone" abre uma sessão da Anam em *audio passthrough*: o microfone vai como PCM de 16 bits (24 kHz, mono), contínuo e com o silêncio, numa sequência só (a Anam espera 480 ms no começo de cada sequência; uma por fala perdia falas curtas e mudava o atraso), e o avatar mexe a boca com a voz da pessoa, uns 0,5 s depois. Sem roteiro e sem a voz da Anam;
  - a tela, o avatar, a voz e o som da tela são gravados em arquivos separados (`components/studio/layers.ts`). O vídeo do avatar e a voz que volta da Anam vão juntos num arquivo só, então a boca e essa voz nunca se desencontram;
  - gravando, a pessoa pode mostrar o próprio site: os links da aba do estúdio abrem numa aba nova, e o estúdio segue gravando por trás (sair da página de outro jeito pede confirmação). A tela vai até 1920×1080, com um quadro-chave por segundo, para a edição pular de um ponto a outro sem travar; o fim da sessão de 5 minutos é contado num Worker, que segue com a aba escondida;
  - a edição corta trechos (dividir, cortar, cortar o começo ou o fim), muda posição, tamanho, formato e fundo do avatar, escolhe a voz (a que voltou do avatar ou o microfone original) e acerta a sincronia: o MediaPipe (face landmarker, modelo em `public/studio/`) lê a abertura da mandíbula do avatar no primeiro minuto e a compara com a voz; a medida só vale se for forte e igual nas duas metades (`components/studio/lipsync.ts`); senão fica o alinhamento pelo áudio. Há ajuste fino de ±1 s nos dois modos. Também acerta os volumes, e exporta um vídeo só (MP4 no Chrome e no Edge; WebM onde não houver MP4). Tudo no navegador, sem envio ao servidor;
  - o fundo do avatar (8 fotos prontas como numa chamada de vídeo, cor, degradê, desfocado ou uma imagem da pessoa) é trocado no navegador: o MediaPipe (selfie segmenter, modelo em `public/studio/`) recorta a pessoa a cada quadro. As fotos prontas estão em `public/studio/fundos/` (geradas com o FLUX.2 da Workers AI, sem pessoas nem texto);
  - **visuais (roupas e acessórios)**: a pessoa escolhe uma roupa pronta ou descreve uma, e/ou marca acessórios para tirar (fones de ouvido, microfone e fios, óculos, boné ou chapéu), e o FLUX.2 [klein] 9B (Workers AI, binding `AI`, sem chave nova) muda só isso na foto de base, em 3 opções. A base é o quadro do vídeo de consentimento ou um visual já criado (que também nasceu dele); a escolhida vira outro avatar da Anam (`lib/outfits.ts`, `lib/outfit-presets.ts`, tabela `creator_outfits`, até 6 por criador). A imagem sempre nasce do quadro de quem consentiu (não há envio de foto), então nenhum outro rosto entra na licença. Roupas impróprias para vídeo são recusadas. As opções geradas ficam no R2 em `outfit-drafts/` até a escolha. Revogar a licença apaga os visuais e as opções;
  - **áudio**: ao vivo, o microfone passa por filtro de graves e redução de ruído com IA (GTCRN, com RNNoise de reserva, da `@sapphi-red/web-noise-suppressor`, worklets em `public/studio/ruido/`) antes de ir para a Anam e para a gravação, então o barulho não mexe a boca do avatar. Na edição, "Melhorar o áudio" refaz a limpeza fora do tempo real e aplica a "voz de estúdio" (compressor, presença em 3 kHz, limitador e volume padrão de -18 dBFS), e "Cortar pausas longas" corta silêncios de mais de 1,2 s (`components/studio/audio-fx.ts`, `longSilences` em `lib/studio.ts`);
  - **Meus vídeos** (Minha área): cada vídeo exportado é guardado no R2 em partes de 8 MB (`lib/videos.ts`, tabela `studio_videos`, rotas em `/api/videos`), com capa. Assistir (com Range, para pular), baixar e apagar; até 30 vídeos e 600 MB cada, ligados a este navegador por um cookie assinado, como os pedidos. Revogar a licença apaga os vídeos do estúdio daquele avatar;
  - uma sessão do avatar vai até 5 minutos (3 no plano gratuito da Anam). Sem a Anam, o avatar entra com a foto;
  - o modo antigo, com roteiro lido pela voz padrão, continua em `/criador/gravar?id=…&modo=roteiro`.
- **Preço na moeda local:** o país vem da Cloudflare e o câmbio é o do dia. A cobrança é em reais.

Oito influenciadores de demonstração (personas fictícias) são criados sozinhos na
primeira visita: Lu Beleza, Rafa Tech, Nina Casa, Bruno Move, Mari Mãe, Bella Moda,
Lari Pets e Leo Games.

## Stack

- Next.js 16 em **Cloudflare Workers** (OpenNext), com **D1**, **R2** e Rate Limiting (freio de rajada no chat).
- Claude Opus 5.5 (`@anthropic-ai/sdk`): conversa em streaming com ferramenta; roteiro e revisão com saída estruturada.
- Anam (`@anam-ai/js-sdk`) para o avatar realista: ao vivo e nos vídeos de produto (gravados no navegador com `MediaRecorder`). AbacatePay v2 para Pix.
- Drizzle ORM, Tailwind 4.

## Rodar localmente

Requer Node 22.12+ (LTS 22 ou 24) e pnpm.

O `pnpm dev` liga os bindings remotos da Cloudflare (`next.config.ts`): o `AI` (Workers AI,
que confere o vídeo de consentimento e gera as roupas) é sempre remoto. Antes, faça
`pnpm exec wrangler login` (ou defina `CLOUDFLARE_API_TOKEN`); o uso da Workers AI conta
na sua conta da Cloudflare. O D1 e o R2 ficam locais, em `.wrangler/state`.

```bash
pnpm install
cp .env.example .env.local   # ANTHROPIC_API_KEY e ANAM_API_KEY, pelo menos
pnpm db:migrate:local        # cria o D1 local (.wrangler/state)
pnpm dev                     # http://localhost:3000
pnpm preview                 # o mesmo app no runtime da Cloudflare (workerd), porta 8787
```

```bash
pnpm test        # dinheiro, câmbio, região, tetos de uso, Pix (cliente, webhook e pagamento), Anam, gravação do vídeo, roteiro, conversa, consentimento e "Não divulgo"
pnpm typecheck   # gera os tipos das rotas (next typegen) e roda o tsc
pnpm lint
pnpm build       # build do Next, sem segredos
```

O GitHub Actions roda essas quatro checagens a cada push e pull request
(`.github/workflows/ci.yml`), e confere também que as migrações em `drizzle/` batem
com o schema (`pnpm db:generate` não muda nada). Sem segredos e sem deploy.

- Mudou `src/db/schema.ts`? Rode `pnpm db:generate` (cria a migração em `drizzle/`) e
  `pnpm db:migrate:local`.
- Mudou o `wrangler.jsonc`? Rode `pnpm cf-typegen` (atualiza os tipos dos bindings em
  `cloudflare-env.d.ts`).

## Publicar na Cloudflare

Precisa do plano **Workers Paid** (US$ 5/mês): no grátis, o limite de CPU por
requisição é curto demais para o Next.js.

1. Faça login no Wrangler e crie o banco:
   ```bash
   pnpm exec wrangler login
   pnpm exec wrangler d1 create avatara --location=enam
   ```
   Copie o `database_id` que o comando mostrar para o `wrangler.jsonc`.
2. Crie o bucket R2 e ative a URL pública dele:
   ```bash
   pnpm exec wrangler r2 bucket create avatara-media
   pnpm exec wrangler r2 bucket dev-url enable avatara-media
   ```
   Copie a URL `pub-….r2.dev` para `MEDIA_PUBLIC_URL` no `wrangler.jsonc`.
   O binding `AI` (Workers AI, para conferir o vídeo de consentimento) não precisa de criação: já está no `wrangler.jsonc`.
3. Cadastre os segredos:
   ```bash
   pnpm exec wrangler secret put ANTHROPIC_API_KEY
   ```
   Repita o comando para `ANAM_API_KEY`, `ABACATEPAY_API_KEY`, `ABACATEPAY_WEBHOOK_SECRET`
   e `IP_HASH_SALT`.
   - `IP_HASH_SALT` é o segredo do servidor: sal do hash do IP e chave dos cookies assinados
     que provam quem é dono de um avatar, de um pedido e de um vídeo do estúdio. Sem ele em
     produção, o sal do IP é público, nenhum criador cadastrado consegue aprovar ou recusar
     pedidos, e "Meus pedidos" e "Meus vídeos" ficam vazios. Trocá-lo desliga o acesso de
     todos os criadores e esvazia essas listas em todos os navegadores.
4. Publique **de uma cópia sem `.env.local`** (o build embute esse arquivo):
   ```bash
   pnpm run deploy
   ```
   O deploy faz o build, aplica as migrações no D1 e publica o Worker, nessa ordem:
   um build que falha não toca no D1. Uma migração que remove uma coluna NOT NULL
   (ex.: `0001_drop_seller_email`) precisa ficar a segundos da publicação, porque o
   Worker antigo ainda grava `seller_email`. Use `pnpm run deploy`:
   `pnpm deploy` é um comando do próprio pnpm (para workspaces), não este script.
   `pnpm run deploy` e `pnpm run upload` rodam antes `pnpm check:deploy-env`, que
   recusa o deploy se houver `.env`, `.env.local`, `.env.production` ou
   `.env.production.local` na pasta. Se você já publicou com chaves no `.env.local`,
   troque (rotacione) essas chaves.
   No Workers Builds, use como comando de build `npx opennextjs-cloudflare build` e como
   comando de deploy `pnpm db:migrate:remote && npx opennextjs-cloudflare deploy`:
   os comandos padrão não aplicam as migrações, e o código novo falha num banco antigo
   (ex.: a 0001 tira `orders.seller_email`, NOT NULL).
5. Ajuste `APP_URL` no `wrangler.jsonc` para o endereço final e publique de novo.
   Na AbacatePay (Modo Teste), cadastre o webhook `https://<seu-app>/api/webhooks/abacatepay`
   com o mesmo segredo de `ABACATEPAY_WEBHOOK_SECRET`: a AbacatePay precisa mandá-lo no
   cabeçalho `x-webhook-secret` ou na URL (`?webhookSecret=…`). Sem ele, ou sem a
   assinatura HMAC da AbacatePay (`x-webhook-signature`), a rota responde 401.

Confira em `/api/health`: se o banco responde e tem a última migração deste build
(senão, status 503), quais segredos e vars estão definidos (Anthropic, AbacatePay e
o segredo do webhook, Anam, `MEDIA_PUBLIC_URL` e o sal do IP; só sim ou não, sem os
valores) e o país detectado. Os bindings `AI` e `MEDIA` não entram nessa conferência.

## Ética e limites da demo

- As personas são fictícias. Os rostos são avatares de banco licenciados pela
  Anam, e cada um pode ser trocado por um rosto sintético (`ANAM_AVATAR_<SLUG>`).
  Sempre com o selo "Avatar de IA" e #publi.
- Cada criador novo só entra na vitrine depois do vídeo de consentimento. A
  checagem confere a fala, mas ainda não compara rostos nem detecta deepfake ou
  gravação de tela (próximos passos em `docs/ARQUITETURA.md`).
- O vídeo de produto é gravado no navegador de quem abre o pedido e toca em "Gravar o vídeo agora": a aba
  precisa ficar aberta e na frente durante a fala (de 20 a 60 s). Só uma aba grava por vez, e cada aprovação
  abre no máximo 3 sessões da Anam. A voz é uma voz pt-BR padrão da Anam, não a do criador.
- A demo não tem login: quem cadastra um avatar recebe um cookie httpOnly assinado (HMAC) e só esse navegador aprova, recusa e muda a licença dele. Nos avatares de demonstração, qualquer visitante pode aprovar ou recusar pedidos, para testar o fluxo inteiro; a licença deles não muda.
- Tetos diários (globais e por IP) de roteiros, vídeos, conversas, sessões ao vivo e avatares novos,
  um freio de rajada por visitante e sessões de vídeo de no máximo 5 minutos limitam o custo.
- Pedido recusado ou com vídeo falho fica registrado; a devolução do Pix ainda é manual (no Modo Teste nada é cobrado).

## Terceiros

- **MediaPipe** (Google, Apache-2.0): os modelos `face_landmarker.task` (sincronia da boca,
  `components/studio/lipsync.ts`) e `selfie_segmenter.tflite` (recorte do fundo,
  `components/studio/avatar-renderer.ts`) estão em `public/studio/`. O WASM do
  `@mediapipe/tasks-vision` vem do jsDelivr
  (`https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.2/wasm`), na mesma versão do
  `package.json`.
- **Redução de ruído**: os worklets e o WASM em `public/studio/ruido/` são os arquivos do
  `dist/` de `@sapphi-red/web-noise-suppressor` 0.4.1 (MIT), com o GTCRN e o RNNoise.
- **Fundos do estúdio** (`public/studio/fundos/`): gerados uma vez com o FLUX.2 da
  Workers AI, sem pessoas nem texto.

## Licença

MIT.
