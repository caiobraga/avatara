import Image from "next/image";
import Link from "next/link";
import "./HomeHero.css";

const room = "/ao-vivo/demo-lubeleza";

export function HomeHero() {
  return (
    <section className="home-hero" aria-labelledby="home-title">
      <div className="home-content">
        <div className="home-copy">
          <h1 id="home-title">
            Seu avatar <br />vende. <span>Você recebe.</span>
          </h1>
          <p>
            Licencie seu avatar de IA para lives e vídeos de lojas. Você aprova cada roteiro e recebe por minuto no Pix.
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
        </div>

        {/* A captura da simulação inteira abre a sala real. As fotos laterais são decorativas. */}
        <div className="home-fan">
          <Image unoptimized src="/home/tecnologia.webp" alt="" width={720} height={480} className="home-left" />
          <Image unoptimized src="/home/moda.webp" alt="" width={720} height={1080} className="home-right" />
          <Link href={room} className="home-preview" aria-label="Entrar na live da Lu Beleza">
            <Image
              unoptimized
              preload
              src="/home/live-lu.webp"
              width={740}
              height={1206}
              alt="Simulação de live com o avatar da Lu Beleza, que responde à Bia sobre o preço do sérum."
            />
          </Link>
        </div>
      </div>
      <div className="home-platforms">
        <span>Vídeos de produto para</span>
        <strong>TikTok Shop</strong>
        <span className="home-shopee">
          <svg aria-hidden viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 7h16l1 14H3zM8 10V6a4 4 0 0 1 8 0v4" />
          </svg>
          Shopee
        </span>
        <span className="home-mercado">mercado<br />livre</span>
      </div>
    </section>
  );
}
