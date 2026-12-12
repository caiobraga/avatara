import Link from "next/link";
import "./HomeHero.css";

const room = "/ao-vivo/demo-lubeleza";

/** As duas versões de uma foto de public/home: a de 480 px e a original de 768 px. */
const srcSet = (name: string) => `/home/${name}-480.webp 480w, /home/${name}.webp 768w`;

/**
 * Largura na tela das fotos do leque (HomeHero.css): a coluna tem 49% de até 1440 px e o
 * leque, 104,58% dela; no celular, o leque tem min(114,4vw, 535px). A foto da live
 * ocupa 56% do leque, e as fotos laterais, 42,4%.
 */
const PREVIEW_SIZES = "(max-width: 959px) min(64vw, 300px), min(29vw, 413px)";
const SIDE_SIZES = "(max-width: 959px) min(49vw, 227px), min(22vw, 313px)";

export function HomeHero() {
  return (
    <section className="home-hero" aria-labelledby="home-title">
      <div className="home-content">
        <div className="home-copy">
          <h1 id="home-title">
            Seu avatar <br />vende. <span>Você recebe.</span>
          </h1>
          <p>
            Criadores licenciam o próprio avatar de IA, e lojas contratam com ele vídeos e lives de produto. O criador
            define o preço por minuto e aprova cada roteiro.
          </p>
          <div className="home-actions">
            <Link href={room} className="home-primary">
              <svg aria-hidden viewBox="0 0 24 24" fill="currentColor" width="17" height="24">
                <path d="M5 3q0-2 2-1l15 9q1.6 1 0 2L7 22q-2 1-2-1Z" />
              </svg>
              Entrar na live
            </Link>
            <Link href="/criador/novo" className="home-secondary">Licenciar meu avatar</Link>
          </div>
          <Link href="/#vitrine" className="home-brand-link">
            Tem uma loja? Contrate um vídeo com um avatar →
          </Link>
        </div>

        {/*
          A simulação da sala é HTML sobre o rosto da persona de demonstração (rosto de banco da Anam,
          o mesmo da vitrine). Ela abre a sala real. Os retratos laterais têm alt com o nome da persona.
        */}
        <div className="home-fan">
          {/* Fotos no primeiro quadro: sem lazy, com a versão de 480 px para telas menores. */}
          {/* eslint-disable-next-line @next/next/no-img-element -- arquivo estático com srcSet próprio */}
          <img src="/home/rafa-tech.webp" srcSet={srcSet("rafa-tech")} sizes={SIDE_SIZES} alt="Rafa Tech, persona de demonstração do Avatara" width={768} height={1152} decoding="async" className="home-left" />
          {/* eslint-disable-next-line @next/next/no-img-element -- arquivo estático com srcSet próprio */}
          <img src="/home/bella-moda.webp" srcSet={srcSet("bella-moda")} sizes={SIDE_SIZES} alt="Bella Moda, persona de demonstração do Avatara" width={768} height={1152} decoding="async" className="home-right" />
          <Link href={room} className="home-preview" aria-label="Entrar na live da Lu Beleza, persona de demonstração">
            {/* O maior elemento da tela (LCP): prioridade alta. */}
            {/* eslint-disable-next-line @next/next/no-img-element -- arquivo estático com srcSet próprio */}
            <img src="/home/lu-beleza.webp" srcSet={srcSet("lu-beleza")} sizes={PREVIEW_SIZES} fetchPriority="high" width={768} height={1152} alt="" />
            <div className="home-sim" aria-hidden>
              <div className="home-sim-top">
                <span className="home-sim-host">
                  {/* Os mesmos srcSet e sizes da foto grande: o navegador escolhe o mesmo arquivo e não baixa outro. */}
                  {/* eslint-disable-next-line @next/next/no-img-element -- arquivo estático com srcSet próprio */}
                  <img src="/home/lu-beleza.webp" srcSet={srcSet("lu-beleza")} sizes={PREVIEW_SIZES} width={768} height={1152} alt="" />
                  Lu Beleza
                </span>
                <span className="home-sim-tag">Simulação</span>
              </div>
              <div className="home-sim-badges">
                <span className="home-sim-live">AO VIVO</span>
                <span>Avatar de IA · #publi</span>
              </div>
              <div className="home-sim-chat">
                <p>
                  <b>bia</b> Quanto custa o sérum?
                </p>
                <p>
                  <b className="home-sim-name">Lu Beleza</b> O Sérum Vitamina C 10% sai por R$ 49,90. Olha ele aqui.
                </p>
              </div>
              <div className="home-sim-product">
                <span className="home-sim-bottle" />
                <span className="home-sim-info">
                  <small>Produto da live</small>
                  Sérum Vitamina C 10%
                  <strong>R$ 49,90</strong>
                </span>
                <span className="home-sim-buy">Comprar</span>
              </div>
            </div>
          </Link>
        </div>
      </div>
      <p className="home-platforms">
        <span>Vídeos de produto para</span>
        <span>TikTok Shop</span>
        <span>Shopee</span>
        <span>Mercado Livre</span>
      </p>
    </section>
  );
}
