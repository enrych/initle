// A friend link that shares a Daily result (/f/:code?daily=:day) opens the app's page as any friend link does; only
// its link preview differs: the Daily's number for the title, and that result's image (result-image.ts).
import { SHARED_DAILY_PARAM, dailyResultImagePath, friendInvitePath } from "@initle/core";
import { SharedResultPath } from "./requests";
import type { SharedResultLink } from "./result-image";

/** The shared result a page's link names, or null for any other page. */
export function findSharedResultLink(url: URL): SharedResultLink | null {
  const code = url.pathname.split("/").pop() ?? "";
  if (url.pathname !== friendInvitePath(code)) return null;
  const parsed = SharedResultPath.safeParse({ day: url.searchParams.get(SHARED_DAILY_PARAM), code });
  return parsed.success ? parsed.data : null;
}

/** The app's page for the link, with its preview's meta tags (index.html's) set to the result. */
export async function serveSharedResultPage(req: Request, assets: Fetcher, link: SharedResultLink): Promise<Response> {
  const page = await assets.fetch(req);
  if (!page.ok) return page;
  const imageUrl = `${new URL(req.url).origin}${dailyResultImagePath(link.day, link.code)}`;
  const contentByMeta = new Map([
    ["og:title", `Initle #${link.day}`],
    ["og:image", imageUrl],
    ["twitter:image", imageUrl],
    ["og:url", req.url],
  ]);
  return new HTMLRewriter()
    .on("meta", {
      element(meta) {
        const content = contentByMeta.get(meta.getAttribute("property") ?? meta.getAttribute("name") ?? "");
        if (content) meta.setAttribute("content", content);
      },
    })
    .transform(page);
}
