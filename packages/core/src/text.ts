/** `text` without its accents: each accented letter as its plain letter. */
export function stripDiacritics(text: string): string {
  return text.normalize("NFKD").replace(/[̀-ͯ]/g, "");
}

/** The noun for a count: "word" for 1, "words" otherwise. */
export function plural(count: number, one: string, many = `${one}s`): string {
  return count === 1 ? one : many;
}
