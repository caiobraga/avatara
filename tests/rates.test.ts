import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** O cache do câmbio vive no módulo: cada caso importa uma cópia nova. */
async function loadCurrency() {
  vi.resetModules();
  return import("../src/lib/currency");
}

describe("getRates (câmbio do dia)", () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => vi.stubGlobal("fetch", fetchMock));
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("usa a ExchangeRate-API quando ela responde", async () => {
    fetchMock.mockResolvedValue(
      json({ result: "success", rates: { USD: 0.2, EUR: 0.17, GBP: 0.15, MXN: 3.4, ARS: 180, COP: 750, CLP: 170, PEN: 0.7, UYU: 7.5, CAD: 0.27, JPY: 29, CNY: 1.4 } }),
    );
    const { getRates } = await loadCurrency();
    const r = await getRates();
    expect(r.source).toBe("ExchangeRate-API");
    expect(r.rates.USD).toBe(0.2);
  });

  it("cai no Frankfurter e completa as moedas que o BCE não publica", async () => {
    fetchMock.mockResolvedValueOnce(json({}, 500));
    fetchMock.mockResolvedValueOnce(json({ rates: { USD: 0.2, EUR: 0.17, GBP: 0.15, MXN: 3.4, CAD: 0.27, JPY: 29, CNY: 1.4 } }));
    const { getRates, FALLBACK_RATES } = await loadCurrency();
    const r = await getRates();
    expect(r.source).toBe("Frankfurter (BCE) + tabela de reserva (ARS, COP, CLP, PEN, UYU)");
    expect(r.rates.ARS).toBe(FALLBACK_RATES.ARS);
    expect(r.rates.USD).toBe(0.2);
  });

  it("com as duas fontes fora do ar, usa a tabela de reserva e não tenta de novo logo em seguida", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    const { getRates } = await loadCurrency();
    expect((await getRates()).source).toBe("tabela de reserva");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await getRates();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("sem cache, cada chamada faz a própria busca (nenhuma promessa é dividida)", async () => {
    // No Workers, uma requisição cancelada deixaria uma promessa dividida pendente para sempre.
    fetchMock.mockImplementation(async () => json({ result: "success", rates: { USD: 0.2 } }));
    const { getRates } = await loadCurrency();
    const [a, b] = await Promise.all([getRates(), getRates()]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(a.rates.USD).toBe(0.2);
    expect(b.rates.USD).toBe(0.2);
    // Depois, o cache cheio responde sem buscar de novo.
    await getRates();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("com o cache vencido, responde na hora e busca o câmbio novo em segundo plano", async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValueOnce(json({ result: "success", rates: { USD: 0.2 } }));
    const { getRates } = await loadCurrency();
    const first = await getRates();
    vi.advanceTimersByTime(6 * 60 * 60 * 1000 + 1);

    let answer!: (r: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise<Response>((r) => (answer = r)));
    expect(await getRates()).toBe(first);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // Outra chamada com a atualização em curso não repete a busca.
    expect(await getRates()).toBe(first);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    answer(json({ result: "success", rates: { USD: 0.25 } }));
    await vi.advanceTimersByTimeAsync(0);
    expect((await getRates()).rates.USD).toBe(0.25);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("com o cache vencido e as duas fontes fora do ar, mantém a cotação real", async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValueOnce(json({ result: "success", rates: { USD: 0.2 } }));
    const { getRates } = await loadCurrency();
    await getRates();
    vi.advanceTimersByTime(6 * 60 * 60 * 1000 + 1);

    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    await getRates();
    await vi.advanceTimersByTimeAsync(0);
    const r = await getRates();
    expect(r.rates.USD).toBe(0.2);
    expect(r.name).toBe("ExchangeRate-API");
  });

  it("diz a fonte e quais moedas vieram da reserva", async () => {
    fetchMock.mockResolvedValueOnce(json({}, 500));
    fetchMock.mockResolvedValueOnce(json({ rates: { USD: 0.2, EUR: 0.17, GBP: 0.15, MXN: 3.4, CAD: 0.27, JPY: 29, CNY: 1.4 } }));
    const { getRates } = await loadCurrency();
    const r = await getRates();
    expect(r.name).toBe("Frankfurter (BCE)");
    expect(r.fallback).toEqual(["ARS", "COP", "CLP", "PEN", "UYU"]);
  });
});
