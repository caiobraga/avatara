# Avatara

**Marketplace de avatares de criadores para vender no TikTok Shop, na Shopee e em
outras lojas.** O criador licencia o próprio avatar de IA (rosto e voz), define o
preço e o que não divulga. O lojista escolhe um avatar, descreve o produto e recebe
um vídeo vertical pronto para postar. O criador aprova cada roteiro e recebe por
cada vídeo, no Pix.

> Projeto do Hack Brasil 2026, trilha **Cultura & economia criativa**: uma forma
> nova de remunerar quem cria.

## Por que agora

Na China, avatares digitais já fazem lives e vídeos de produto o dia inteiro, e o
modelo está chegando ao TikTok Shop e à Shopee no mundo todo. Quem ganha hoje são
as ferramentas. O criador, cujo rosto e voz vendem, fica de fora ou vê o rosto
usado sem permissão. O Avatara põe o criador no centro: o avatar é dele, a licença
é dele e a maior parte do dinheiro também.

## Como funciona

1. **O criador licencia o avatar.** Ele aceita três termos explícitos (uso da
   imagem e da voz, poder de recusa e de revogação, selo de IA). Define nichos,
   preço, jeito de falar e as categorias que não divulga.
2. **O lojista contrata.** Ele escolhe o avatar na vitrine e descreve o produto.
3. **A IA escreve o roteiro e revisa o produto** (Claude, com saída estruturada):
   - um gancho para os 3 primeiros segundos, a fala no jeito do criador, a legenda e as hashtags;
   - bloqueia categorias proibidas (apostas, armas, tabaco, medicamentos,
     promessas de renda) e as que o criador recusa;
   - tira promessas enganosas ("emagrece", "cura", "garantido") e avisa o que mudou.
4. **O lojista paga por Pix** (AbacatePay). 80% fica com o criador e 20% com a plataforma.
5. **O criador aprova ou recusa.** Nenhum vídeo sai sem a aprovação dele. Se
   ele recusar, o pagamento volta.
6. **A HeyGen gera o vídeo** 9:16 com o avatar falando o roteiro. A legenda
   leva "Conteúdo feito com IA · #publi".

## Arquitetura

```
Lojista ──▶ /avatares/[id] ──▶ Claude (roteiro + revisão) ──▶ pedido
        ──▶ /pedidos/[id]  ──▶ AbacatePay (Pix) ──webhook──▶ pago
Criador ──▶ /criador       ──▶ aprova ──▶ HeyGen v3 (vídeo 9:16) ──▶ pronto
```

- **Next.js 16** (App Router, Server Components, Server Actions), TypeScript, Tailwind 4.
- **Claude Opus 5.5** pelo SDK oficial, com saída estruturada (Zod). Os dados do
  lojista entram como dados, não como instruções.
- **HeyGen API v3**: `POST /v3/videos` (avatar ou foto, `aspect_ratio: 9:16`, com
  `Idempotency-Key`) e `GET /v3/videos/{id}`.
- **AbacatePay API v2**: Pix por checkout transparente, simulação no Modo Teste e
  webhook com dupla verificação (segredo + HMAC-SHA256 do corpo cru).
- **Drizzle ORM** com libSQL: arquivo SQLite local, Turso em produção.
- Dinheiro sempre em centavos inteiros. Os tetos diários de roteiros e de vídeos
  protegem a demo pública de custo sem fim.

Código principal: [`src/lib/market.ts`](src/lib/market.ts),
[`src/lib/script.ts`](src/lib/script.ts), [`src/lib/heygen.ts`](src/lib/heygen.ts),
[`src/lib/abacatepay.ts`](src/lib/abacatepay.ts).

## Rodar localmente

Requer Node 22+ e pnpm.

```bash
pnpm install
cp .env.example .env.local   # ANTHROPIC_API_KEY, HEYGEN_API_KEY, ABACATEPAY_API_KEY
pnpm db:push                 # cria o banco local
pnpm db:seed --reset         # criadores de demonstração (com avatares da HeyGen se houver chave)
pnpm dev
```

- Use a chave do **Modo Teste** da AbacatePay: nada é cobrado e o botão "Simular
  pagamento" aparece.
- Sem `HEYGEN_API_KEY`, tudo funciona até a aprovação. O vídeo falha com aviso e
  o botão "Tentar de novo".

```bash
pnpm test        # dinheiro, divisão do valor, datas, webhook e cliente HeyGen
pnpm typecheck
pnpm lint
```

## Publicar (Vercel + Turso)

1. Crie um banco no [Turso](https://turso.tech) e rode
   `DATABASE_URL=libsql://... DATABASE_AUTH_TOKEN=... pnpm exec drizzle-kit push`.
2. Importe o repositório na Vercel e configure as variáveis do `.env.example`.
3. Na AbacatePay (Modo Teste), cadastre o webhook
   `https://<seu-app>/api/webhooks/abacatepay` com o evento `transparent.completed`.

## Ética e limites da demo

- As personas de demonstração são fictícias. Os rostos e as vozes são avatares
  públicos licenciados pela HeyGen, ou ilustrações quando não há chave. Nenhum
  dado de pessoa real.
- No produto, o criador grava o próprio Digital Twin na HeyGen, só com consentimento.
- A demo não tem login: os painéis do criador e do lojista ficam abertos para o júri.
- O repasse ao criador aparece no painel. No produto, ele usaria as subcontas e o
  `splits` do Pix da AbacatePay.

## Licença

MIT
