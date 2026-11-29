# Avatara

**Live commerce com avatares de criadores.** O criador licencia o próprio avatar de
IA. O público conversa ao vivo, em português, com um avatar realista e vê os
produtos na tela. Lojistas do TikTok Shop, da Shopee e do Mercado Livre contratam
vídeos. Cada uso é aprovado pelo criador, identificado como IA e pago no Pix.

> Projeto do Hack Brasil 2026, trilha **Cultura & economia criativa**: uma forma
> nova de remunerar quem cria. Arquitetura e pesquisa: [docs/ARQUITETURA.md](docs/ARQUITETURA.md).

## O que dá para fazer

- **Conversar ao vivo com um avatar realista** (`/ao-vivo/[id]`):
  - rosto e voz em tempo real (Anam), com o Claude como cérebro;
  - legenda, cartão de produto que aparece na hora e chat por texto ou microfone;
  - sem chave ou sem créditos, a sala segue com o vídeo parado da mesma pessoa, voz do aparelho e legenda.
- **Contratar um vídeo** (`/avatares/[id]`):
  - a IA escreve o roteiro no jeito do criador e barra produtos proibidos e promessas enganosas;
  - o pagamento é por Pix (AbacatePay, Modo Teste);
  - o criador aprova, e a HeyGen gera o vídeo vertical.
- **Ser criador** (`/criador`): licenciar o avatar com um **vídeo de consentimento**,
  aprovar ou recusar roteiros, ver os ganhos (80% de cada vídeo), pausar e revogar a licença:
  - a própria pessoa grava no navegador, de 20 a 75 s: lê o nome, a autorização e um código aleatório, e depois fala um texto de produto do seu jeito;
  - o link vale uma vez e por 24 h, e abre no celular por QR code;
  - o Whisper (Workers AI) confere a fala, e uma imagem do vídeo vira o avatar ao vivo (Anam): o rosto é o de quem consentiu;
  - o mesmo vídeo treina o gêmeo digital da HeyGen, com a voz clonada, para os vídeos de produto; a pessoa confirma no link da HeyGen pelo painel;
  - revogar apaga o rosto (Anam, HeyGen e R2), a voz clonada e recusa os pedidos pendentes.
- **Usar o próprio avatar** (plano reduzido): no painel, o criador pede vídeos do avatar dele
  por R$ 19,90 cada (ou o preço dele, se for menor), sem repasse e sem aprovação: o vídeo sai logo após o Pix.
- **Preço na moeda local:** o país vem da Cloudflare e o câmbio é o do dia. A cobrança é em reais.

Cinco influenciadores de demonstração (personas fictícias) são criados sozinhos na
primeira visita: Lu Beleza, Rafa Tech, Nina Casa, Bruno Move e Mari Mãe.

## Stack

- Next.js 16 em **Cloudflare Workers** (OpenNext), com **D1**, **R2** e Rate Limiting.
- Claude Opus 5.5 (`@anthropic-ai/sdk`): conversa em streaming com ferramenta; roteiro e revisão com saída estruturada.
- Anam (`@anam-ai/js-sdk`) para o avatar realista em tempo real. HeyGen v3 para vídeos. AbacatePay v2 para Pix.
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
pnpm test        # dinheiro, moedas, divisão, datas, webhook, cliente HeyGen, consentimento
pnpm typecheck
pnpm lint
```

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
   Repita o comando para `ANAM_API_KEY`, `ABACATEPAY_API_KEY`, `ABACATEPAY_WEBHOOK_SECRET`, `HEYGEN_API_KEY` e `IP_HASH_SALT`.
4. Publique **de uma cópia sem `.env.local`** (o build embute esse arquivo):
   ```bash
   pnpm deploy
   ```
   O deploy aplica as migrações no D1 e publica o Worker.
5. Ajuste `APP_URL` no `wrangler.jsonc` para o endereço final e publique de novo.
   Na AbacatePay (Modo Teste), cadastre o webhook `https://<seu-app>/api/webhooks/abacatepay`.

Confira tudo em `/api/health`.

## Ética e limites da demo

- As personas são fictícias. Os rostos são avatares de banco licenciados pela
  Anam, e cada um pode ser trocado por um rosto sintético (`ANAM_AVATAR_<SLUG>`).
  Sempre com o selo "Avatar de IA" e #publi.
- Cada criador novo só entra na vitrine depois do vídeo de consentimento. A
  checagem confere a fala, mas ainda não compara rostos nem detecta deepfake ou
  gravação de tela (próximos passos em `docs/ARQUITETURA.md`).
- A demo não tem login. Os avatares de demonstração não podem ser alterados pelo público.
- Tetos diários (globais e por IP) e sessões de vídeo de no máximo 5 minutos limitam o custo.

## Licença

MIT.
