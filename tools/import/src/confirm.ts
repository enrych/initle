// A typed confirmation before a write to D1: the person types the word asked for, or nothing is written.
import { createInterface as createPrompt } from "node:readline/promises";

export async function confirmed(word: string, question: string): Promise<boolean> {
  const prompt = createPrompt({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question(`${question} Type "${word}" to confirm: `);
  prompt.close();
  return answer.trim() === word;
}
