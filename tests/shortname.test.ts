import { describe, expect, it } from "vitest";
import { shortName } from "../src/components/live/LiveRoom";

describe("shortName (sugestões da sala ao vivo)", () => {
  it.each([
    ["Fone Bluetooth com Cancelamento de Ruído ANC", "Fone Bluetooth"],
    ["Sérum Vitamina C 10% Glow (30 ml)", "Sérum Vitamina C"],
    ["Air Fryer 4 L Antiaderente", "Air Fryer"],
    ["Jogo de Potes Herméticos de Vidro (5 peças)", "Jogo de Potes"],
    ["Kit 3 Batons Matte Longa Duração", "Kit 3 Batons"],
    ["Legging Fitness Cintura Alta", "Legging Fitness"],
    ["Carregador Turbo USB-C 30 W", "Carregador Turbo"],
  ])("%s -> %s", (input, out) => {
    expect(shortName(input)).toBe(out);
  });
});
