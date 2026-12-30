import { monthLabel } from "../lib/parse";

const DASH = "Not shown";
export const money = (n: number | null) =>
  n === null ? DASH : `${n < 0 ? "−" : ""}PKR ${Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
export const number = (n: number | null) => (n === null ? DASH : n.toLocaleString("en-US", { maximumFractionDigits: 2 }).replace("-", "−"));
export const month = (m: string | null) => (m === null ? DASH : monthLabel(m));
export const shortMonth = (m: string) => `${monthLabel(m).slice(0, 3)} ${m.slice(2, 4)}`;
export const date = (d: string | null) =>
  d === null ? DASH : new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new Error("Couldn't reach the app's server. Check that it's still running.");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) throw new Error(data?.error ?? "The server returned an unexpected response.");
  return data as T;
}
export const postJson = <T,>(url: string, body: unknown) =>
  api<T>(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
export const message = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong.");

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
export const duration = (seconds: number) =>
  seconds < 60 ? plural(seconds, "second") : `${plural(Math.floor(seconds / 60), "minute")} ${plural(seconds % 60, "second")}`;
/** Rounded, because it is only an estimate. */
export const timeLeft = (seconds: number) =>
  seconds < 10 ? "Almost done" : seconds < 55 ? `About ${Math.ceil(seconds / 10) * 10} seconds left` : `About ${plural(Math.max(1, Math.round(seconds / 60)), "minute")} left`;
