import { feedback as feedbackTable } from "@initle/db";
import { database } from "@initle/db/d1";
import type { Feedback } from "./feedback";

export async function saveFeedback(db: D1Database, feedback: Feedback): Promise<void> {
  await database(db).insert(feedbackTable).values(feedback);
}
