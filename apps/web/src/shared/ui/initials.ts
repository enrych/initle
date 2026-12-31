/** The first character of a name's first and last words, in capitals: "Ada King Lovelace" is "AL". */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "";
  const firstCharacter = (word: string) => Array.from(word)[0]!.toLocaleUpperCase();
  const ends = words.length === 1 ? [words[0]!] : [words[0]!, words.at(-1)!];
  return ends.map(firstCharacter).join("");
}
