import { roomPath } from "../routing/routes";

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** The player closed the share sheet. */
const isShareCancelled = (e: unknown) => e instanceof Error && e.name === "AbortError";

/** Native share sheet when available, clipboard otherwise. Returns what happened. */
export async function shareOrCopy(data: { title?: string; text: string; url?: string }): Promise<"shared" | "copied" | "failed"> {
  if (navigator.share) {
    try {
      await navigator.share(data);
      return "shared";
    } catch (e) {
      if (isShareCancelled(e)) return "failed";
      // Any other share failure: copy instead.
    }
  }
  return (await copyText(data.url ? `${data.text}\n${data.url}` : data.text)) ? "copied" : "failed";
}

export function inviteUrl(code: string): string {
  return `${location.origin}${roomPath(code)}`;
}
