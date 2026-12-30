const STYLE: Record<string, [string, string]> = {
  Ready: ["good", "✓"], Match: ["good", "✓"],
  "Needs review": ["warn", "!"], "Doesn't match": ["warn", "!"],
  "Couldn't read": ["bad", "×"], "Can't check": ["muted", "–"], Reading: ["muted", "…"], Waiting: ["muted", "…"],
};

export function StatusBadge({ status }: { status: string }) {
  const [tone, icon] = STYLE[status] ?? ["muted", "–"];
  return <span className={`badge ${tone}`}><span aria-hidden>{icon}</span> {status}</span>;
}
