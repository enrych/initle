import { PACKS, dailyItem, dayDate } from "@initle/core";
import { describe, expect, it } from "vitest";
import { db } from "./helpers";

type Row = { id: string; pack_id: string; answer: string; hint: string; aliases: string; about: string | null; daily_date: string | null };

const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

// One-time check before packs-data.ts is deleted: the seed is exactly the compiled packs and the compiled Daily order.
describe("puzzles seed equals the compiled packs (#31)", () => {
  it("every pack and puzzle row equals its compiled entry", async () => {
    const packs = (await db.prepare("SELECT * FROM packs ORDER BY sort_order").all<Record<string, unknown>>()).results;
    expect(packs).toEqual(Object.values(PACKS).map((p, i) => ({ id: p.id, name: p.name, category: p.region, description: p.description, sort_order: i + 1 })));
    const rows = (await db.prepare("SELECT * FROM puzzles").all<Row>()).results;
    const compiled = Object.values(PACKS).flatMap((p) => p.items);
    expect(rows.length).toBe(compiled.length);
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const item of compiled) {
      const r = byId.get(item.id)!;
      expect({ id: r.id, pack: r.pack_id, text: r.answer, hint: r.hint, aliases: JSON.parse(r.aliases), about: r.about }).toEqual({ ...item, about: null });
    }
  });

  it("the schedule is the compiled Daily order for every day up to tomorrow", async () => {
    const rows = (await db.prepare("SELECT id, daily_date FROM puzzles WHERE daily_date IS NOT NULL ORDER BY daily_date").all<Row>()).results;
    const last = tomorrow();
    const days = rows.filter((r) => r.daily_date! <= last);
    expect(days.length).toBeGreaterThanOrEqual(51); // 2026-11-01 .. 2026-12-21
    days.forEach((r, i) => {
      expect(r.daily_date).toBe(dayDate(i + 1));
      expect(r.id, r.daily_date!).toBe(dailyItem(i + 1).id);
    });
    expect(days.at(-1)!.daily_date).toBe(last);
  });
});
