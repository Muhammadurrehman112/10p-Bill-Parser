/** Evaluates + - * / and brackets. Returns null for anything else, so model text is never executed. */
export function evaluate(expression: string): number | null {
  const source = expression.replace(/,/g, "").replace(/×/g, "*").replace(/÷/g, "/").replace(/[−–]/g, "-");
  if (!/^[\d\s.+\-*/()]+$/.test(source)) return null;
  const tokens = source.match(/\d+(?:\.\d+)?|[+\-*/()]/g) ?? [];
  let i = 0;
  const fail = (): never => { throw new Error("bad expression"); };
  const factor = (): number => {
    const token = tokens[i++];
    if (token === "-") return -factor();
    if (token === "(") {
      const value = sum();
      return tokens[i++] === ")" ? value : fail();
    }
    return token !== undefined && /^\d/.test(token) ? Number(token) : fail();
  };
  const product = (): number => {
    let value = factor();
    while (tokens[i] === "*" || tokens[i] === "/") value = tokens[i++] === "*" ? value * factor() : value / factor();
    return value;
  };
  const sum = (): number => {
    let value = product();
    while (tokens[i] === "+" || tokens[i] === "-") value = tokens[i++] === "+" ? value + product() : value - product();
    return value;
  };
  try {
    const value = sum();
    return i === tokens.length && Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

/** Numbers in prose, with their printed precision. Dates such as 24-Sep-2026 yield 24 and 2026. */
export function numbersIn(text: string): { value: number; decimals: number }[] {
  return [...text.matchAll(/\d[\d,]*(?:\.\d+)?/g)].map((m) => {
    const clean = m[0].replace(/,/g, "");
    return { value: Number(clean), decimals: clean.split(".")[1]?.length ?? 0 };
  });
}

/** Numbers in the text that can't be traced to a source number, allowing for rounding. */
export function unsupportedNumbers(text: string, sources: number[]): number[] {
  const known = sources.map(Math.abs);
  return numbersIn(text)
    .filter(({ value, decimals }) => {
      if (decimals === 0 && value <= 12) return false; // counts such as "3 months"
      const slack = 0.5 * 10 ** -decimals + 1e-6;
      return !known.some((k) => Math.abs(k - value) <= slack);
    })
    .map(({ value }) => value);
}
