/** Datas no fuso do Brasil (America/Sao_Paulo), como texto YYYY-MM-DD. */

const TIME_ZONE = "America/Sao_Paulo";

export function todayISO(now: Date = new Date()): string {
  // en-CA formata como YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}
