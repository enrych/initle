export function ClueChip({ hint }: { hint: string }) {
  return <p className="rounded-full border-[3px] border-outline bg-cream px-4 py-1.5 text-sm font-bold text-outline shadow-[0_3px_0_var(--color-outline)]">Clue: {hint}</p>;
}
