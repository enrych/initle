// A typed confirmation before a write to D1: the person types the word asked for, or nothing is written.
import { createInterface as createPrompt } from "node:readline/promises";
import { type Database, applyStatements, nameOf } from "./d1";

export async function confirmed(word: string, question: string): Promise<boolean> {
  const prompt = createPrompt({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question(`${question} Type "${word}" to confirm: `);
  prompt.close();
  return answer.trim() === word;
}

/** Print the statements, then apply them all or none once `word` is typed; without it, nothing is applied. */
export async function applyWhenConfirmed(statements: string[], word: string, db: Database): Promise<void> {
  console.log(statements.join("\n"));
  if (!(await confirmed(word, `Apply this to the ${nameOf(db)} database?`))) {
    console.log("Not confirmed; nothing applied.");
    return;
  }
  await applyStatements(statements, db);
  console.log("Applied.");
}
