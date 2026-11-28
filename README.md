# Avatara

**Live commerce com avatares de criadores.** O criador licencia o próprio avatar de
IA. O público conversa com o avatar ao vivo, em português, e vê os produtos na tela.
Lojistas do TikTok Shop, da Shopee e do Mercado Livre contratam vídeos. Cada uso é
aprovado pelo criador, identificado como IA e pago no Pix.

> Projeto do Hack Brasil 2026, trilha **Cultura & economia criativa**: uma forma
> nova de remunerar quem cria. Arquitetura e pesquisa: [docs/ARQUITETURA.md](docs/ARQUITETURA.md).

## O que dá para fazer

- **Conversar ao vivo com um avatar** (`/ao-vivo/[id]`): avatar 3D com leitura
  labial em português, voz, legenda, cartão de produto que aparece na hora e chat
  por texto ou microfone. Roda no navegador, sem instalar nada.
- **Contratar um vídeo** (`/avatares/[id]`): a IA escreve o roteiro no jeito do
  criador e barra produtos proibidos e promessas enganosas. O pagamento é por Pix
  (AbacatePay, Modo Teste). O criador aprova, e a HeyGen gera o vídeo vertical.
- **Ser criador** (`/criador`): licenciar o avatar com três consentimentos
  explícitos, aprovar ou recusar roteiros, ver ganhos (80% de cada vídeo) e pausar
  a licença.

Cinco influenciadores de demonstração (personas fictícias) já vêm prontos, cada um
com voz, jeito de falar e produtos próprios: Lu Beleza, Bia Tech, Dona Neide,
Carol Move e Mari Mãe.

## Stack

- Next.js 16 (App Router, Server Components, Server Actions), TypeScript, Tailwind 4.
- Claude Opus 5.5 (`@anthropic-ai/sdk`):
  - conversa em streaming, com ferramenta para mostrar produtos;
  - roteiro e revisão com saída estruturada.
- TalkingHead (MIT) + three.js para o avatar 3D, com o módulo de leitura labial
  pt-BR. Modelo base MPFB/MakeHuman (CC0), comprimido para 3 MB.
- HeyGen API v3 (vídeo 9:16), AbacatePay API v2 (Pix), Vercel Blob.
- Drizzle ORM + libSQL: SQLite local, Turso em produção, com migrações versionadas.

## Rodar localmente

Requer Node 22+ e pnpm.

```bash
pnpm install
cp .env.example .env.local   # pelo menos ANTHROPIC_API_KEY
pnpm db:migrate              # cria o banco local
pnpm db:seed                 # influenciadores e produtos de demonstração
pnpm dev
```

Sem chaves, a vitrine, as salas e o avatar 3D funcionam. A conversa pede a
`ANTHROPIC_API_KEY`, o Pix pede a `ABACATEPAY_API_KEY` (Modo Teste) e o vídeo
pede a `HEYGEN_API_KEY`. Veja o que está configurado em `/api/health`.

```bash
pnpm test        # dinheiro, divisão, datas, webhook e cliente HeyGen
pnpm typecheck
pnpm lint
```

## Publicar na Vercel

1. Importe o repositório na Vercel.
2. Em Storage, adicione o **Turso** e o **Blob**. As variáveis são injetadas sozinhas.
3. Configure `ANTHROPIC_API_KEY`, `ABACATEPAY_API_KEY`, `ABACATEPAY_WEBHOOK_SECRET`,
   `HEYGEN_API_KEY` e `IP_HASH_SALT`.
4. Faça o deploy. O build aplica as migrações e cria os influenciadores (`pnpm build`).
5. Na AbacatePay (Modo Teste), cadastre o webhook
   `https://<seu-app>/api/webhooks/abacatepay` com o evento `transparent.completed`.

## Ética e limites da demo

- As personas são fictícias. O corpo 3D é um modelo aberto (CC0), sem rosto de pessoa real.
- Todo conteúdo leva o selo "Avatar de IA" e #publi, e tudo o que o avatar diz fica registrado.
- A demo não tem login. Os avatares de demonstração não podem ser alterados pelo público.
- Tetos diários (globais e por IP) limitam o custo da demo pública.

## Licença

MIT. O modelo 3D MPFB/MakeHuman é CC0.
