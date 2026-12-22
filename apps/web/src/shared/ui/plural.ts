/** The noun for a count: "word" for 1, "words" otherwise. */
export function plural(count: number, one: string, many = `${one}s`): string {
  return count === 1 ? one : many;
}
