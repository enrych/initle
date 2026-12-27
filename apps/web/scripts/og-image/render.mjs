// Renders the link-preview image (public/og.png, 1200x630) from og.html, in the app's own colours: the template's
// --color-* variables are read from src/index.css, which owns them. Run after changing either:
// pnpm --filter web og-image (fetches the fonts from Google Fonts, as the app does).
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const SIZE = { width: 1200, height: 630 };
const template = fileURLToPath(new URL("./og.html", import.meta.url));
const stylesheet = fileURLToPath(new URL("../../src/index.css", import.meta.url));
const output = fileURLToPath(new URL("../../public/og.png", import.meta.url));

const colors = (await readFile(stylesheet, "utf8")).match(/--color-[\w-]+:\s*[^;]+;/g);
if (!colors) throw new Error(`No --color-* variables in ${stylesheet}`);

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: SIZE });
  await page.goto(`file://${template}`);
  await page.addStyleTag({ content: `:root { ${colors.join(" ")} }` });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: output });
} finally {
  await browser.close();
}
