# Avatara

**Live commerce com avatares de criadores.** O criador licencia o próprio avatar de
IA. O público conversa ao vivo, em português, com um avatar realista e vê os
produtos na tela. Lojistas do TikTok Shop, da Shopee e do Mercado Livre contratam
vídeos. Cada uso é aprovado pelo criador (um a um, ou pré-aprovado quando o roteiro passa na revisão), identificado como IA e pago por Pix, cartão ou boleto.

> Projeto do Hack Brasil 2026, trilha **Cultura & economia criativa**: uma forma
> nova de remunerar quem cria. Arquitetura e pesquisa: [docs/ARQUITETURA.md](docs/ARQUITETURA.md).

**Demo:** https://avatara.caiotagb.workers.dev

## O que dá para fazer

- **Conversar ao vivo com um avatar realista** (`/ao-vivo/[id]`):
  - rosto e voz em tempo real (Anam), com o Claude como cérebro;
  - legenda, cartão de produto que aparece na hora e chat por texto ou microfone;
  - sem chave ou sem créditos, a sala segue com o vídeo parado da mesma pessoa, voz do aparelho e legenda.
- **Contratar um vídeo** (`/avatares/[id]`):
  - a loja diz onde vende (TikTok Shop, Shopee, Mercado Livre, Amazon ou outra loja), e o roteiro convida a comprar
    lá; no vídeo, isso é só um rótulo, sem conexão com a loja (as conexões do TikTok Shop e do Mercado Livre são da live paga);
  - a IA escreve o roteiro no jeito do criador e barra produtos proibidos e promessas enganosas;
  - o pagamento é por Pix, cartão de crédito (até 12x) ou boleto (AbacatePay, Modo Teste);
  - o criador aprova (ou pré-aprova os roteiros que passam na revisão);
  - depois da aprovação, a Anam renderiza no servidor dela o avatar realista falando o roteiro (no corpo inteiro, a fal);
    na página do pedido, o navegador põe o selo "Avatar de IA · #publi" no vídeo vertical (9:16) e o manda para o R2.
    Se a Anam recusar o vídeo, o navegador grava a sessão ao vivo do avatar falando o roteiro.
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
- **Gravar com o meu avatar** (Estúdio → "Avatar com roteiro" e "Avatar ao vivo", `LiveAvatarRecorder`, formato
  `live_record`). Com roteiro (o modo padrão do Estúdio), o criador escreve até 4.000 caracteres e o avatar fala com
  a voz dele (a sessão da Anam com `anamVoiceId` e `talk`; a gravação para sozinha 2,2 s depois que o avatar se
  cala). Ao vivo, o criador fala e o avatar mexe a boca com a voz dele, na hora (Anam em áudio direto,
  `enableAudioPassthrough`; o microfone vai em PCM 16 kHz só quando há voz). Grava o avatar sozinho ou no canto por cima da tela; a gravação (até 5 min) vai
  para Vídeos com o selo de IA. Os minutos são pacotes de 1, 3 ou 5 (grátis do mês primeiro, depois Pix com o minuto
  da Anam), reservados e medidos pela Anam como os da live (lib/live.ts, `hasLiveMinutes`).
- **Foto para os vídeos** (lib/video-photo.ts, `creators.video_photo_key`, migração 0011): em Meu avatar o
  criador manda uma foto nítida do rosto (reduzida no navegador para JPEG de até 2048 px, até 4,4 MB, em
  /api/video-photo, só o dono, com o consentimento aceito e marcando que a foto é dele; o servidor não compara esse rosto
  com o do vídeo de consentimento). Os modelos de vídeo da fal (a cena do corpo inteiro e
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
- **Estúdio** (`/criador/estudio`, `StudioRecorder`, contas da cena em `lib/scene.ts`): o lugar de gravar o avatar
  falando, no menu do criador e no painel. Abre em "Avatar com roteiro"; depois vêm "Avatar ao vivo" (os dois são o
  `LiveAvatarRecorder`) e "Eu na câmera", que grava só a câmera (em pé), a tela com a câmera no canto ou só a tela, com
  prévia ao vivo, escolha da câmera e do microfone, medidor de volume, canto, tamanho e formato da câmera, espelhar,
  contagem, pausar e continuar; depois, assistir, baixar ou salvar.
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
- **Live paga** (`/avatares/[id]` → `/pedidos/[id]` → `/live/[id]`): a loja compra um pacote de
  15, 30, 60 ou 120 minutos ao vivo (Pix, cartão ou boleto), o criador aprova e a transmissão abre:
  - o palco 9:16 com o avatar realista vai para o OBS (captura de janela,
    ou fonte de navegador com o link de transmissão assinado), e do OBS para uma plataforma que aceite live com
    avatar de IA. Não vai para o TikTok LIVE: o TikTok Shop não aceita voz de IA em LIVE. Ou fica na sala do Avatara;
  - o operador digita as perguntas do chat da live (as plataformas não entregam os comentários a outros apps)
    e o avatar responde só com os fatos dos produtos da live;
  - o servidor reserva o tempo de cada sessão, a aba avisa a cada 15 s que segue no ar, e ao fechar o servidor
    pergunta à Anam quanto a sessão durou e devolve ao pacote o que sobrou (`lib/live.ts`); o pacote acabou, a live para;
  - a loja conecta o **TikTok Shop** (OAuth do Partner Center) ou o **Mercado Livre** (OAuth do DevCenter), e os
    produtos ativos entram na vitrine da live, ou digita os produtos à mão. O código das duas conexões está pronto,
    mas elas estão desligadas na demo pública (`tiktokShop` e `mercadoLivre` são `false` em `/api/health`): cada uma
    precisa do app aprovado na plataforma e das variáveis dele (ver "Publicar na Cloudflare").
- **Ser criador** (`/criador`): licenciar o avatar com um **vídeo de consentimento**,
  definir a licença por minuto, aprovar ou recusar roteiros e lives, ver os ganhos (a licença inteira), pausar e revogar a licença:
  - a própria pessoa grava no navegador, de 20 a 75 s: lê o nome, a autorização e um código aleatório, e depois fala um texto de produto do seu jeito;
  - o link vale uma vez e por 24 h, e abre no celular por QR code;
  - o Whisper (Workers AI) confere a fala, e uma foto dos primeiros segundos do vídeo, tirada no navegador e enviada
    à parte, vira o avatar realista (Anam), ao vivo e nos vídeos de produto. O servidor ainda não confere se esse rosto
    é o de quem falou (limites conhecidos em `docs/ARQUITETURA.md`);
  - revogar apaga o rosto (Anam e R2) e recusa os pedidos pendentes.
- **Usar o próprio avatar**: no painel, o criador pede vídeos ou lives do avatar dele pagando só o
  minuto de plataforma (R$ 0,99 por minuto, no mínimo R$ 1,00 por Pix), sem licença e sem aprovação.
- **Preço na moeda local:** o país vem da Cloudflare e o câmbio é o do dia. A cobrança é em reais.

Oito influenciadores de demonstração (personas fictícias) são criados sozinhos na
primeira visita: Lu Beleza, Rafa Tech, Nina Casa, Bruno Move, Mari Mãe, Bella Moda,
Lari Pets e Leo Games.

## Stack

- Next.js 16 em **Cloudflare Workers** (OpenNext), com **D1**, **R2** e Rate Limiting (freio de rajada no chat, nas sessões do avatar, nos envios de arquivo e no login).
- Claude Opus 5.5 (`@anthropic-ai/sdk`): conversa em streaming com ferramenta; roteiro e revisão com saída estruturada.
- Anam (`@anam-ai/js-sdk` e a API dela) para o avatar realista: ao vivo e nos vídeos de produto (renderizados no servidor da Anam; o navegador põe o selo com `MediaRecorder`). fal para o corpo inteiro (OmniHuman, Kling), as vozes dos vídeos (MiniMax) e o vídeo próprio (Sync Labs). AbacatePay v2 para Pix (transparente) e para cartão e boleto (checkout).
- Drizzle ORM, Tailwind 4.

## Rodar localmente

Requer Node 22.12+ (LTS 22 ou 24) e pnpm.

No `pnpm dev`, o `next.config.ts` liga os bindings remotos, e o único remoto é o `AI` (Workers AI, que confere
o vídeo de consentimento): faça antes `pnpm exec wrangler login` (ou defina `CLOUDFLARE_API_TOKEN`). O uso conta
na sua conta da Cloudflare. O D1, o R2, o `IMAGES` e o Rate Limiting ficam locais (D1 e R2 em `.wrangler/state`).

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

O GitHub Actions (`.github/workflows/ci.yml`) roda a cada push e pull request, com Node 22:
`pnpm install --frozen-lockfile`, `pnpm exec next typegen`, `pnpm typecheck`, `pnpm lint`, `pnpm test`,
`pnpm build` e `pnpm db:generate`, que falha se mudar algo em `drizzle/` (o schema e as migrações não podem
divergir). Sem segredos e sem deploy.

- Mudou `src/db/schema.ts`? Rode `pnpm db:generate` (cria a migração em `drizzle/`) e `pnpm db:migrate:local`.
- Mudou os bindings ou as vars do `wrangler.jsonc`? Rode `pnpm cf-typegen` (refaz `cloudflare-env.d.ts`).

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
   e `IP_HASH_SALT`. Opcionais: `FAL_KEY` (corpo inteiro, visual do avatar, vídeo próprio,
   "Com o meu avatar" e o clone da voz dos vídeos), `TIKTOK_SHOP_APP_SECRET` (com as vars
   `TIKTOK_SHOP_APP_KEY` e `TIKTOK_SHOP_SERVICE_ID`) e `ML_CLIENT_SECRET` (com a var `ML_CLIENT_ID`;
   no DevCenter, a URL de retorno é `https://<seu-app>/api/mercado-livre/callback`). As demais vars
   opcionais (vozes, preços, tetos e hosts de autorização) estão em `docs/ARQUITETURA.md`.
   - `IP_HASH_SALT` é o segredo do servidor: sal do hash do IP e chave HMAC dos cookies e
     links assinados: "Meus pedidos" (`avatara_pedidos`), os avatares e as empresas de antes
     da conta com senha (`avatara_criador`, `avatara_empresa` e o link de acesso de 24 h) e o
     link de transmissão da live (`?k=`). Também deriva as chaves que cifram os tokens do TikTok
     Shop e do Mercado Livre. A sessão da conta (`avatara_sessao`) não depende dele. Sem ele em produção, o sal
     do IP é público, "Meus pedidos" fica vazio, os avatares e empresas sem conta perdem o
     acesso, a live não tem link de transmissão e o TikTok Shop e o Mercado Livre não conectam. Trocá-lo desliga
     esses cookies e links em todos os navegadores.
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
   Na AbacatePay (Modo Teste), cadastre o webhook `https://<seu-app>/api/webhooks/abacatepay` com os eventos
   `transparent.completed` (Pix) e `checkout.completed` (cartão e boleto). Um webhook não muda depois de criado:
   para um evento novo, crie outro com a mesma URL e o mesmo segredo. A chave da API precisa das permissões
   `TRANSPARENT:CREATE`, `TRANSPARENT:READ`, `PRODUCT:CREATE`, `CHECKOUT:CREATE` e `CHECKOUT:READ`.

Confira em `/api/health`: se o banco responde e tem a última migração deste build (senão,
status 503), quais integrações estão configuradas (Anthropic, AbacatePay e o segredo do
webhook, Anam, fal, `MEDIA_PUBLIC_URL`, o sal do IP, o TikTok Shop e o Mercado Livre; só sim ou não, sem os
valores) e o país detectado. Os bindings (`AI`, `MEDIA`, `IMAGES`) não entram nessa conferência.

## Ética e limites da demo

- As personas são fictícias. Os rostos são avatares de banco licenciados pela
  Anam, e cada um pode ser trocado por um rosto sintético (`ANAM_AVATAR_<SLUG>`).
  Sempre com o selo "Avatar de IA" e #publi.
- Cada criador novo só entra na vitrine depois do vídeo de consentimento. A
  checagem confere a fala, mas ainda não compara rostos nem detecta deepfake ou
  gravação de tela. A foto que vira o avatar (e a "Foto para os vídeos") chega do
  navegador, e o servidor não prova que é o rosto de quem falou (limites conhecidos
  e próximos passos em `docs/ARQUITETURA.md`).
- O vídeo de produto é renderizado pela Anam (ou pela fal, no corpo inteiro), mas o selo é posto no navegador:
  quem abre o pedido toca em "Pôr o selo e salvar o vídeo", e a aba precisa ficar aberta e na frente pelo tempo
  do vídeo. Se a Anam recusar o vídeo, o navegador grava a sessão ao vivo ("Gravar o vídeo agora"), e cada
  aprovação abre no máximo 3 sessões da Anam. Só uma aba faz isso por vez. A voz é a do avatar: a pt-BR padrão
  da Anam, ou o clone do criador.
- Criadores e empresas entram com e-mail e senha (`/entrar`): só quem entra na conta dona do avatar aprova,
  recusa e muda a licença dele. Avatares e empresas de antes da conta seguem com um cookie httpOnly assinado
  (HMAC) até passarem para uma conta. Quem pede fora da conta de uma empresa acompanha o pedido pelo cookie de "Meus pedidos".
  O painel dos avatares de demonstração é aberto a todos, para testar o fluxo inteiro, mas cada visitante só vê,
  aprova ou recusa os pedidos que ele mesmo fez (neste navegador ou pela empresa dele); a licença deles não muda.
- Tetos diários (globais e por IP) de roteiros, vídeos, conversas, sessões ao vivo, avatares novos, lives
  pagas, corpo inteiro, visuais, clones de voz e tentativas de entrar, um freio de rajada por visitante e
  sessões de vídeo de no máximo 5 minutos (fora da live paga) limitam o custo.
- Pedido recusado ou com vídeo falho fica registrado; a devolução do Pix ainda é manual (no Modo Teste nada é cobrado).
- No Modo Teste, "Simular pagamento" libera o trabalho pago de verdade: o vídeo na Anam ou na fal e os minutos
  ao vivo custam para nós. Só os tetos de `lib/guard.ts` e o tamanho do pacote da live limitam esse custo.

## Terceiros

- Serviços: Anthropic (Claude), Anam (avatar e voz da live), AbacatePay (Pix, cartão e boleto), fal (OmniHuman, Kling,
  `nano-banana-pro`, MiniMax e Sync Labs), TikTok Shop Open API, API do Mercado Livre, Cloudflare (Workers, D1, R2, Workers AI,
  Images e Rate Limiting) e, para o câmbio, ExchangeRate-API (`open.er-api.com`), com a Frankfurter (BCE)
  de reserva. As chaves ficam só no servidor.
- Fonte DM Sans (`src/app/fonts/dm-sans.woff2`), sob a SIL Open Font License 1.1 (`src/app/fonts/OFL.txt`).
- `public/google50f7e752fdaa6c5e.html`: verificação do site no Google Search Console. Mantenha no deploy.

## Licença

MIT.
