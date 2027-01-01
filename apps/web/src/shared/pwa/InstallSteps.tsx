import { cn } from "../ui/cn";

/** How to add Initle to the Home Screen (or Dock) by hand, where the browser has no install dialog: useInstall's `steps`. */
export function InstallSteps({ steps, className }: { steps: string[]; className?: string }) {
  return (
    <ol className={cn("list-decimal space-y-1 pl-6 text-left", className)}>
      {steps.map((step) => (
        <li key={step}>{step}</li>
      ))}
    </ol>
  );
}
