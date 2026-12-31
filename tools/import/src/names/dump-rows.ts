// Rows of a Wikipedia database dump (MariaDB's mysqldump, gzipped: https://dumps.wikimedia.org/enwiki/), read as
// data, never run. Each row is a line of its own, "(10,0,'Title','',''),", in the column order of its CREATE TABLE.
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { createGunzip } from "node:zlib";

const ESCAPES: Record<string, string> = { n: "\n", r: "\r", t: "\t", "0": "\0", Z: "\x1a" };

/** Each row's line. */
export async function* dumpRowLines(file: string): AsyncGenerator<string> {
  for await (const line of createInterface({ input: createReadStream(file).pipe(createGunzip()), crlfDelay: Infinity })) if (line.startsWith("(")) yield line;
}

/** A row's first `count` values, as text (numbers too); NULL is null. Reading stops there: dumps have millions of rows. */
export function valuesOf(line: string, count: number): (string | null)[] {
  const values: (string | null)[] = [];
  let i = 1;
  while (values.length < count) {
    if (line[i] === "'") {
      let text = "";
      for (i++; line[i] !== "'"; i++) text += line[i] === "\\" ? (ESCAPES[line[++i]!] ?? line[i]) : line[i];
      values.push(text);
      i += 2;
    } else {
      const end = nextEnd(line, i);
      const raw = line.slice(i, end);
      values.push(raw === "NULL" ? null : raw);
      i = end + 1;
    }
  }
  return values;
}

/** A row's last value, a number: read from the end of the line, without the values before it. */
export function lastNumberOf(line: string): number {
  const close = line.lastIndexOf(")");
  return Number(line.slice(line.lastIndexOf(",", close) + 1, close));
}

/** A row's first value, a number. */
export const firstNumberOf = (line: string) => Number(line.slice(1, line.indexOf(",")));

/** Where an unquoted value ends: its comma, or the row's closing bracket. */
function nextEnd(line: string, from: number): number {
  const comma = line.indexOf(",", from);
  const close = line.indexOf(")", from);
  return comma === -1 || (close !== -1 && close < comma) ? close : comma;
}
