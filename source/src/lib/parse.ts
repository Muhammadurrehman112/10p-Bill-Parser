const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** "Rs. 19,964" -> 19964, "38209CR" -> -38209, "39411 / 2" (arrears / age) -> 39411, "" -> null. */
export function parseAmount(text: string): number | null {
  const clean = text.replace(/[−–]/g, "-").replace(/,/g, "").trim();
  const match = clean.match(/\d+(?:\.\d+)?|\.\d+/);
  if (!match) return null;
  const value = Number(match[0]);
  const before = clean.slice(0, match.index);
  const after = clean.slice(match.index! + match[0].length);
  const negative = /-\s*(rs\.?|pkr)?\s*$/i.test(before) || /\(\s*$/.test(before) || /^\s*(cr\b|-\s*$)/i.test(after);
  return negative && value !== 0 ? -value : value;
}

function monthNumber(name: string): number | null {
  const index = MONTHS.indexOf(name.slice(0, 3).toLowerCase());
  return index < 0 ? null : index + 1;
}
const fullYear = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));
const pad = (n: number) => String(n).padStart(2, "0");

/** "Apr-26", "SEP25", "MAR 2026", "03/26" or "2026-03" -> "2026-03". */
export function parseMonth(text: string): string | null {
  const t = text.trim();
  let month: number | null = null;
  let year: number | null = null;
  let m: RegExpMatchArray | null;
  if ((m = t.match(/^([a-z]{3,9})[\s\-/.,']*(\d{4}|\d{2})$/i))) {
    month = monthNumber(m[1]!);
    year = fullYear(m[2]!);
  } else if ((m = t.match(/^(\d{4})-(\d{1,2})$/))) {
    year = Number(m[1]);
    month = Number(m[2]);
  } else if ((m = t.match(/^(\d{1,2})[/-](\d{4}|\d{2})$/))) {
    month = Number(m[1]);
    year = fullYear(m[2]!);
  }
  return month && year && month <= 12 ? `${year}-${pad(month)}` : null;
}

/** "22nd Sep 2026", "07-Apr-2026", "17 JUL 26", "04/05/26" (day first) or ISO -> "2026-09-22". */
export function parseDate(text: string): string | null {
  const t = text.trim();
  let parts: [number, number | null, number] | null = null;
  let m: RegExpMatchArray | null;
  if ((m = t.match(/^(\d{1,2})(?:st|nd|rd|th)?[\s\-/.,]*([a-z]{3,9})[\s\-/.,]*(\d{4}|\d{2})$/i))) {
    parts = [fullYear(m[3]!), monthNumber(m[2]!), Number(m[1])];
  } else if ((m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/))) {
    parts = [Number(m[1]), Number(m[2]), Number(m[3])];
  } else if ((m = t.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4}|\d{2})$/))) {
    parts = [fullYear(m[3]!), Number(m[2]), Number(m[1])];
  }
  if (!parts || !parts[1]) return null;
  const [year, month, day] = parts as [number, number, number];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${year}-${pad(month)}-${pad(day)}`;
}

export function addMonths(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const index = y * 12 + (m - 1) + delta;
  return `${Math.floor(index / 12)}-${pad((index % 12) + 1)}`;
}

export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}
