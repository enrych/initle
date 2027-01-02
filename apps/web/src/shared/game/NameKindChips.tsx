import { Chip } from "../ui/ui";
import { cn } from "../ui/cn";
import { NAME_KINDS } from "./example";

/** The kinds of names that count, as chips. `size`: the chips'. */
export function NameKindChips({ size, className }: { size?: "sm"; className?: string }) {
  return (
    <ul className={cn("flex flex-wrap justify-center", size === "sm" ? "gap-1.5" : "gap-2", className)} aria-label="Names that count">
      {Object.values(NAME_KINDS).map(({ emoji, label }) => (
        <li key={label}>
          <Chip icon={emoji} size={size}>
            {label}
          </Chip>
        </li>
      ))}
    </ul>
  );
}
