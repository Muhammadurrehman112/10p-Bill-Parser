/** A coloured mark that makes the provider easy to spot. The provider's name is always written beside it. */
export function ProviderMark({ provider }: { provider: string | null | undefined }) {
  return <span className={`mark-provider ${provider ?? "none"}`} aria-hidden>{provider ? provider.slice(0, 2) : "?"}</span>;
}
