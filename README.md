# Avatara

**Live commerce com avatares de criadores.** O criador licencia o próprio avatar de
IA. O público conversa ao vivo, em português, com um avatar realista e vê os
produtos na tela. Lojistas do TikTok Shop, da Shopee e do Mercado Livre contratam
vídeos. Cada uso é aprovado pelo criador (um a um, ou pré-aprovado quando o roteiro passa na revisão), identificado como IA e pago no Pix.

> Projeto do Hack Brasil 2026, trilha **Cultura & economia criativa**: uma forma
> nova de remunerar quem cria. Arquitetura e pesquisa: [docs/ARQUITETURA.md](docs/ARQUITETURA.md).

## O que dá para fazer

- **Conversar ao vivo com um avatar realista** (`/ao-vivo/[id]`):
  - rosto e voz em tempo real (Anam), com o Claude como cérebro;
  - legenda, cartão de produto que aparece na hora e chat por texto ou microfone;
  - sem chave ou sem créditos, a sala segue com o vídeo parado da mesma pessoa, voz do aparelho e legenda.
- **Contratar um vídeo** (`/avatares/[id]`):
  - a IA escreve o roteiro no jeito do criador e barra produtos proibidos e promessas enganosas;
  - o pagamento é por Pix, cartão de crédito (até 12x) ou boleto (AbacatePay, Modo Teste);
  - o criador aprova (ou pré-aprova os roteiros que passam na revisão);
  - na página do pedido, o avatar realista (Anam) fala o roteiro e o navegador grava o vídeo vertical (9:16, com o selo "Avatar de IA · #publi"), que vai para o R2. Sem gerador de vídeo de fora.
- **Preço por minuto de vídeo** (`lib/pricing.ts`): gravado ou ao vivo, é o mesmo minuto.
  Quem contrata paga o **minuto de plataforma** (R$ 0,99, perto do nosso custo, `PLATFORM_MINUTE_CENTS`)
  mais a **licença de imagem por minuto** que o criador define (de R$ 1,00 a R$ 100,00). O criador
  recebe a licença inteira; a plataforma fica só com o minuto de plataforma (12/12/2026: sem corte da licença).
  Um vídeo de 25 a 45 s é 1 minuto (arredondado para cima).
- **Vídeo pronto, para o criador** (`/pedidos/[id]`, `components/orders/VideoTools.tsx`):
  - "Editar este vídeo": cortar o começo e o fim, legenda com a fala e música de fundo (arquivo do
    criador), no navegador e sem cobrança. O vídeo vem pela nossa origem (`/api/orders/[id]/video`)
    para o canvas poder ser gravado.
  - "Mudar a fala": no uso próprio, o criador escreve outra fala e o mesmo avatar grava de novo num
    pedido novo (`createSpeechEdit`), sem o Claude e sem aprovação; paga só os minutos da fala nova.
- **Conta de criador** (`/entrar`, `/conta`, `lib/auth.ts`): e-mail e senha (hash PBKDF2-SHA256, 100.000
  rodadas, com sal), sessão por cookie httpOnly com token aleatório (o banco guarda só o SHA-256), "Sair",
  "Sair de todos os aparelhos" e trocar a senha. Cadastrar um avatar exige a conta. Um avatar com conta só é
  cuidado por quem entra nela; um avatar antigo (só o cookie do navegador) mostra "Proteja o seu avatar" e passa
  para a conta ao criar ou entrar. Ainda sem "Esqueci a senha" (falta um serviço de e-mail).
- **Sua voz** (`/criador/avatar`, `lib/voice.ts`): o criador grava de 15 a 60 s (ou usa o áudio do vídeo de
  consentimento), confirma que a voz é dele, e clonamos na Anam (a live; `anamStockVoiceId` guarda a padrão) e na
  MiniMax pela fal (os vídeos; `falVoiceId`). Cada um falha sozinho e fica na voz padrão. Com o clone, a voz
  masculina libera o corpo inteiro. Revogar a licença apaga o clone da Anam e tira o da MiniMax do banco (ela o
  apaga depois de 7 dias sem falar).
- **Gravar ao vivo com o meu avatar** (Estúdio → "Meu avatar ao vivo", `LiveAvatarRecorder`, formato `live_record`): o criador fala e o
  avatar mexe a boca com a voz dele, na hora (Anam em áudio direto, `enableAudioPassthrough`; o microfone vai em
  PCM 16 kHz só quando há voz). Grava o avatar sozinho ou no canto por cima da tela; a gravação (até 5 min) vai
  para Vídeos com o selo de IA. Os minutos são pacotes de 1, 3 ou 5 (grátis do mês primeiro, depois Pix com o minuto
  da Anam), reservados e medidos pela Anam como os da live (lib/live.ts, `hasLiveMinutes`).
- **Foto para os vídeos** (lib/video-photo.ts, `creators.video_photo_key`, migração 0011): em Meu avatar o
  criador manda uma foto nítida do rosto (reduzida no navegador para JPEG de até 2048 px, até 4,4 MB, em
  /api/video-photo, só o dono, com o consentimento aceito). Os modelos de vídeo da fal (a cena do corpo inteiro e
  "Com o meu avatar") partem dela, e não do retrato que a Anam refaz (pequeno e já gerado por IA).
  "Usar também no avatar ao vivo" põe uma cópia na prévia do visual, e "Usar este visual" refaz o avatar da Anam.
  O econômico agora é o Kling AI Avatar v2 **Pro** (US$ 0,115/s, `KLING_MINUTE_CENTS`). Desde 12/12/2026 o corpo
  inteiro é subsidiado: R$ 15,00 o minuto de plataforma no premium e R$ 5,00 no econômico, abaixo do custo da fal (decisão 25).
- **Minutos grátis do uso próprio** (`FREE_SELF_MINUTES_PER_MONTH` em lib/pricing.ts, `freeMinutesLeft` em
  lib/market.ts, `orders.free_minutes`): cada avatar tem 3 minutos grátis por mês (UTC) nos vídeos de si mesmo, em
  qualquer formato (lives não). O que passa paga só o minuto de plataforma. Um pedido todo grátis não tem Pix: vira
  pago na hora. Pedido cancelado, recusado, barrado ou que falhou devolve os minutos.
- **Com o meu avatar** (página de uma gravação, `createAvatarVoiceOrder`, formato `avatar_voice`): o áudio da
  gravação (WAV, tirado no navegador, até 59 s) faz o retrato do avatar falar, com a boca em sincronia (Kling ou
  OmniHuman na fal). Pago por Pix por minuto, como "Pedir um vídeo para mim", e começa sozinho depois do Pix. Numa
  gravação da tela, "Montar" põe o vídeo pronto do avatar no lugar do quadro da câmera (`recordings.layout`), com
  o som da gravação, e salva como gravação nova.
- **Estúdio** (`/criador/estudio`, `StudioRecorder`, contas da cena em `lib/scene.ts`): o lugar de gravar, no menu
  do criador e no painel. "Eu na câmera" grava só a câmera (em pé), a tela com a câmera no canto ou só a tela, com
  prévia ao vivo, escolha da câmera e do microfone, medidor de volume, canto, tamanho e formato da câmera, espelhar,
  contagem, pausar e continuar; depois, assistir, baixar ou salvar. "Meu avatar ao vivo" é o `LiveAvatarRecorder`.
  A página Vídeos só lista e leva ao Estúdio.
- **Gravações** (Estúdio, `lib/recordings.ts`): o criador grava no site, com a voz dele, sem IA e sem cobrança
  (até 5 minutos, 60 por avatar). Cada gravação tem a página `/criador/videos/[id]`: nome, baixar, o editor (cortar,
  legenda, música) com "Salvar no site", que troca o arquivo pela versão editada, e apagar. Os arquivos
  ficam privados no R2 (`recordings/`); só o navegador do criador lê, por `/api/recordings/[id]/video`.
- **Meu vídeo, com a fala nova** (`/criador/avatar` → "Use o seu avatar", `lib/own-video.ts`): o criador
  manda um vídeo que gravou (câmera ou tela com o rosto) e escreve outra fala. A MiniMax clona a voz de
  um trecho do vídeo, fala o texto nessa voz, e a Sync Labs (lipsync-2) sincroniza a boca, tudo na fal.
  Só no uso próprio (provedor `sync`, nunca oferecido às lojas), R$ 29,90 por minuto
  (`OWN_VIDEO_MINUTE_CENTS`). Os arquivos enviados saem do R2 quando o vídeo fica pronto.
- **Visual do avatar** (`/criador/avatar`, `lib/look.ts`): fundo e roupa prontos; a fal
  (`nano-banana-pro/edit`, precisa de `FAL_KEY`) faz a prévia e, aprovada, ela vira um avatar novo
  na Anam com a mesma voz. A voz (feminina ou masculina) muda no Perfil.
- **Live no TikTok** (`/avatares/[id]` → `/pedidos/[id]` → `/live/[id]`): a loja compra um pacote de
  15, 30, 60 ou 120 minutos ao vivo por Pix, o criador aprova e a transmissão abre:
  - o palco 9:16 com o avatar realista vai para o TikTok LIVE Studio ou o OBS (captura de janela,
    ou fonte de navegador com o link de transmissão assinado);
  - o operador digita as perguntas do chat do TikTok (a API do TikTok não entrega os comentários da live)
    e o avatar responde só com os fatos dos produtos da live;
  - o servidor mede os minutos com batidas a cada 15 s (`lib/live.ts`) e fecha a sessão quando o pacote acaba;
  - a loja conecta o **TikTok Shop** (OAuth do Partner Center) ou o **Mercado Livre** (OAuth do DevCenter,
    `lib/mercado-livre.ts`) e os produtos ativos entram na vitrine da live, ou digita os produtos à mão.
- **Ser criador** (`/criador`): licenciar o avatar com um **vídeo de consentimento**,
  definir a licença por minuto, aprovar ou recusar roteiros e lives, ver os ganhos (a licença inteira), pausar e revogar a licença:
  - a própria pessoa grava no navegador, de 20 a 75 s: lê o nome, a autorização e um código aleatório, e depois fala um texto de produto do seu jeito;
  - o link vale uma vez e por 24 h, e abre no celular por QR code;
  - o Whisper (Workers AI) confere a fala, e uma imagem do vídeo vira o avatar realista (Anam), ao vivo e nos vídeos de produto: o rosto é o de quem consentiu;
  - revogar apaga o rosto (Anam e R2) e recusa os pedidos pendentes.
- **Usar o próprio avatar**: no painel, o criador pede vídeos ou lives do avatar dele pagando só o
  minuto de plataforma (R$ 0,99 por minuto, no mínimo R$ 1,00 por Pix), sem licença e sem aprovação.
- **Preço na moeda local:** o país vem da Cloudflare e o câmbio é o do dia. A cobrança é em reais.

Oito influenciadores de demonstração (personas fictícias) são criados sozinhos na
primeira visita: Lu Beleza, Rafa Tech, Nina Casa, Bruno Move, Mari Mãe, Bella Moda,
Lari Pets e Leo Games.

## Stack

- Next.js 16 em **Cloudflare Workers** (OpenNext), com **D1**, **R2** e Rate Limiting (freio de rajada no chat).
- Claude Opus 5.5 (`@anthropic-ai/sdk`): conversa em streaming com ferramenta; roteiro e revisão com saída estruturada.
- Anam (`@anam-ai/js-sdk`) para o avatar realista: ao vivo e nos vídeos de produto (gravados no navegador com `MediaRecorder`). AbacatePay v2 para Pix (transparente) e para cartão e boleto (checkout).
- Drizzle ORM, Tailwind 4.

## Rodar localmente

Requer Node 22+ e pnpm.

```bash
pnpm install
cp .env.example .env.local   # ANTHROPIC_API_KEY e ANAM_API_KEY, pelo menos
pnpm db:migrate:local        # cria o D1 local (.wrangler/state)
pnpm dev                     # http://localhost:3000
pnpm preview                 # o mesmo app no runtime da Cloudflare (workerd), porta 8787
```

```bash
pnpm test        # dinheiro, câmbio, região, tetos de uso, Pix (cliente, webhook e pagamento), Anam, gravação do vídeo, roteiro, conversa, consentimento e "Não divulgo"
pnpm typecheck
pnpm lint
```

O GitHub Actions roda essas três checagens a cada push e pull request
(`.github/workflows/ci.yml`), sem segredos e sem deploy.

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
   O binding `IMAGES` (Cloudflare Images, para os retratos menores da vitrine) também não: sem ele, a vitrine usa o retrato original.
3. Cadastre os segredos:
   ```bash
   pnpm exec wrangler secret put ANTHROPIC_API_KEY
   ```
   Repita o comando para `ANAM_API_KEY`, `ABACATEPAY_API_KEY`, `ABACATEPAY_WEBHOOK_SECRET`
   e `IP_HASH_SALT`.
   - `IP_HASH_SALT` é o segredo do servidor: sal do hash do IP e chave do cookie que prova
     quem é dono de um avatar. Sem ele em produção, o sal do IP é público e nenhum criador
     cadastrado consegue aprovar ou recusar pedidos. Trocá-lo desliga o acesso de todos os criadores.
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
   No Workers Builds, use como comando de deploy `pnpm db:migrate:remote && npx opennextjs-cloudflare deploy`:
   os comandos padrão não aplicam as migrações, e o código novo falha num banco antigo
   (ex.: a 0001 tira `orders.seller_email`, NOT NULL).
5. Ajuste `APP_URL` no `wrangler.jsonc` para o endereço final e publique de novo.
   Na AbacatePay (Modo Teste), cadastre o webhook `https://<seu-app>/api/webhooks/abacatepay` com os eventos
   `transparent.completed` (Pix) e `checkout.completed` (cartão e boleto). Um webhook não muda depois de criado:
   para um evento novo, crie outro com a mesma URL e o mesmo segredo. A chave da API precisa das permissões
   `TRANSPARENT:CREATE`, `TRANSPARENT:READ`, `PRODUCT:CREATE`, `CHECKOUT:CREATE` e `CHECKOUT:READ`.

Confira tudo em `/api/health`: o banco, cada integração configurada (inclusive o
sal do IP) e o país detectado.

## Ética e limites da demo

- As personas são fictícias. Os rostos são avatares de banco licenciados pela
  Anam, e cada um pode ser trocado por um rosto sintético (`ANAM_AVATAR_<SLUG>`).
  Sempre com o selo "Avatar de IA" e #publi.
- Cada criador novo só entra na vitrine depois do vídeo de consentimento. A
  checagem confere a fala, mas ainda não compara rostos nem detecta deepfake ou
  gravação de tela (próximos passos em `docs/ARQUITETURA.md`).
- O vídeo de produto é gravado no navegador de quem abre o pedido e toca em "Gravar o vídeo agora": a aba
  precisa ficar aberta e na frente durante a fala (de 20 a 60 s). Só uma aba grava por vez, e cada aprovação
  abre no máximo 3 sessões da Anam. A voz é a do avatar: a pt-BR padrão da Anam, ou o clone do criador.
- A demo não tem login: quem cadastra um avatar recebe um cookie httpOnly assinado (HMAC) e só esse navegador aprova, recusa e muda a licença dele. Nos avatares de demonstração, qualquer visitante pode aprovar ou recusar pedidos, para testar o fluxo inteiro; a licença deles não muda.
- Tetos diários (globais e por IP) de roteiros, vídeos, conversas, sessões ao vivo e avatares novos,
  um freio de rajada por visitante e sessões de vídeo de no máximo 5 minutos limitam o custo.
- Pedido recusado ou com vídeo falho fica registrado; a devolução do Pix ainda é manual (no Modo Teste nada é cobrado).

## Licença

MIT.
