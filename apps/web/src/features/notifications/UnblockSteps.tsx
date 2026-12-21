import { cn } from "../../shared/ui/cn";
import { isIos, isStandalone } from "../../shared/pwa/pwa";

/** How to allow notifications again once they're blocked, for the browser this looks like (one set, or a generic one). */
export function unblockSteps(): string {
  const ua = navigator.userAgent;
  const site = location.hostname;
  if (isIos()) return "Open Settings → Notifications → Initle → turn on Allow Notifications.";
  if (/Android/.test(ua))
    return isStandalone()
      ? "Long-press the Initle icon → App info → Notifications → Allow."
      : `In your browser, tap ⋮ → Settings → Site settings → Notifications → ${site} → Allow.`;
  if (/Firefox\//.test(ua)) return "Click the icon left of the address → clear the Notifications block, then reload.";
  if (/Edg\/|Chrome\//.test(ua)) return "Click the icon left of the address → Site settings → Notifications → Allow, then reload.";
  if (/Macintosh/.test(ua) && /Safari\//.test(ua)) return `Safari → Settings → Websites → Notifications → ${site} → Allow.`;
  return `Open your browser's site settings for ${site}, allow notifications, then reload.`;
}

/** A small "How to turn on" disclosure with the steps above. */
export function UnblockSteps({ className, open }: { className?: string; open?: boolean }) {
  return (
    <details className={cn("text-sm", className)} open={open}>
      <summary className="cursor-pointer font-extrabold text-muted underline-offset-4 hover:text-ink hover:underline">How to turn on</summary>
      <p className="mt-1 text-muted">{unblockSteps()}</p>
    </details>
  );
}
