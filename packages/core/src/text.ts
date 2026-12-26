/** `text` without its accents: each accented letter as its plain letter. */
export function stripDiacritics(text: string): string {
  return text.normalize("NFKD").replace(/[̀-ͯ]/g, "");
}
