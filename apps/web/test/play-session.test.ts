import type { EntryResult } from "@initle/core/client";
import { describe, expect, it } from "vitest";
import { type PlaySession, createPlaySession, foundEntries, notCountedEntries } from "../src/shared/play/play-session";

const PATTINSON = { entityId: 1, label: "Robert Pattinson", alias: "Robert Pattinson", entityClass: "person" };
const PLANT = { entityId: 2, label: "Robert Plant", alias: "Robert Plant", entityClass: "person" };
const ACCEPTED_PATTINSON = { result: "accepted", ...PATTINSON, receipt: "pattinson-receipt" } as const;
const ACCEPTED_PLANT = { result: "accepted", ...PLANT, receipt: "plant-receipt" } as const;
const NOT_COUNTED = { result: "not_counted", receipt: "not-counted-receipt" } as const;

/** A game's transport stand-in: answers each entry from `results` (by the text sent), and records what it was sent. */
function playWith(results: Record<string, EntryResult>) {
  const sent: string[] = [];
  const session = createPlaySession(async (text) => {
    sent.push(text);
    const result = results[text];
    if (!result) throw new Error(`no answer set for "${text}"`);
    return result;
  });
  return { session, sent };
}

/** A transport that answers only when told to: for what happens while an entry is being checked. */
function playHeld() {
  const answers: ((result: EntryResult) => void)[] = [];
  const session = createPlaySession(() => new Promise<EntryResult>((resolve) => answers.push(resolve)));
  return { session, answers };
}

async function enter(session: PlaySession, text: string) {
  session.type(text);
  await session.submit();
}

describe("an entry that is a name", () => {
  it("joins the found names, newest first, and leaves the input empty", async () => {
    const { session, sent } = playWith({ "Robert Plant": ACCEPTED_PLANT, "robert pattinson": ACCEPTED_PATTINSON });
    await enter(session, "  Robert Plant ");
    await enter(session, "robert pattinson");
    expect(sent).toEqual(["Robert Plant", "robert pattinson"]);
    expect(session.state.get()).toEqual({
      text: "",
      isChecking: false,
      correction: null,
      entries: [
        { text: "robert pattinson", ...ACCEPTED_PATTINSON },
        { text: "Robert Plant", ...ACCEPTED_PLANT },
      ],
      latestAnswer: { sent: "robert pattinson", answer: ACCEPTED_PATTINSON },
    });
  });

  it("stays the latest answer, to be announced, while the next entry is typed", async () => {
    const { session } = playWith({ "Robert Plant": ACCEPTED_PLANT });
    await enter(session, "Robert Plant");
    session.type("Ricky");
    expect(session.state.get().latestAnswer).toEqual({ sent: "Robert Plant", answer: ACCEPTED_PLANT });
  });

  it("is checked along with the entries so far, for a game whose server keeps none", async () => {
    const seen: unknown[] = [];
    const session = createPlaySession(async (_text, entries) => {
      seen.push(entries);
      return ACCEPTED_PLANT;
    });
    await enter(session, "Robert Plant");
    await enter(session, "Robert Plant");
    expect(seen).toEqual([[], [{ text: "Robert Plant", ...ACCEPTED_PLANT }]]);
  });

  it("is marked already found the second time, and stays found once", async () => {
    const { session } = playWith({ "Robert Plant": ACCEPTED_PLANT, "robert plant": { result: "already_found", ...PLANT } });
    await enter(session, "Robert Plant");
    await enter(session, "robert plant");
    const { entries, text } = session.state.get();
    expect(entries).toEqual([
      { text: "robert plant", result: "already_found", ...PLANT },
      { text: "Robert Plant", ...ACCEPTED_PLANT },
    ]);
    expect(foundEntries(entries)).toEqual([{ text: "Robert Plant", ...ACCEPTED_PLANT }]);
    expect(notCountedEntries(entries)).toEqual([]);
    expect(text).toBe("");
  });

  it("is marked already found once however often it is typed again, the mark on top", async () => {
    const alreadyFound = { result: "already_found", ...PLANT } as const;
    const { session } = playWith({ "Robert Plant": ACCEPTED_PLANT, "robert plant": alreadyFound, "ROBERT  PLANT": alreadyFound, "red panda": NOT_COUNTED });
    await enter(session, "Robert Plant");
    await enter(session, "robert plant");
    await enter(session, "red panda");
    await enter(session, "ROBERT  PLANT");
    expect(session.state.get().entries).toEqual([
      { text: "ROBERT  PLANT", ...alreadyFound },
      { text: "red panda", ...NOT_COUNTED },
      { text: "Robert Plant", ...ACCEPTED_PLANT },
    ]);
  });
});

describe("an entry that isn't a name", () => {
  it("is kept as typed with a not-counted mark, and typing goes on from an empty input", async () => {
    const { session } = playWith({ "red panda": NOT_COUNTED, "Robert Plant": ACCEPTED_PLANT });
    await enter(session, "red panda");
    await enter(session, "Robert Plant");
    const { entries, text, correction } = session.state.get();
    expect(entries).toEqual([
      { text: "Robert Plant", ...ACCEPTED_PLANT },
      { text: "red panda", ...NOT_COUNTED },
    ]);
    expect(notCountedEntries(entries)).toEqual([{ text: "red panda", ...NOT_COUNTED }]);
    expect(foundEntries(entries)).toEqual([{ text: "Robert Plant", ...ACCEPTED_PLANT }]);
    expect({ text, correction }).toEqual({ text: "", correction: null });
  });

  it("is marked once however it is typed, its mark moved to the top as typed last", async () => {
    const otherReceipt = { result: "not_counted", receipt: "other-receipt" } as const;
    const { session } = playWith({ "red panda": NOT_COUNTED, "Robert Plant": ACCEPTED_PLANT, "Red  Panda": otherReceipt });
    await enter(session, "red panda");
    await enter(session, "Robert Plant");
    await enter(session, "Red  Panda");
    expect(session.state.get()).toMatchObject({
      text: "",
      entries: [
        { text: "Red  Panda", ...otherReceipt },
        { text: "Robert Plant", ...ACCEPTED_PLANT },
      ],
    });
  });
});

describe("a correction", () => {
  const misspelt = () => playWith({ "Robert Patinson": { result: "corrected", name: "Robert Pattinson" }, "Robert Pattinson": ACCEPTED_PATTINSON });

  it("is offered above the input, which keeps what was typed, and adds no entry", async () => {
    const { session } = misspelt();
    await enter(session, "Robert Patinson");
    expect(session.state.get()).toEqual({ text: "Robert Patinson", isChecking: false, correction: { typed: "Robert Patinson", name: "Robert Pattinson" }, entries: [], latestAnswer: { sent: "Robert Patinson", answer: { result: "corrected", name: "Robert Pattinson" } } });
  });

  it("is accepted by Enter again: the corrected name goes into the input and is submitted", async () => {
    const { session, sent } = misspelt();
    await enter(session, "Robert Patinson");
    const accepted = session.submit();
    expect(session.state.get()).toMatchObject({ text: "Robert Pattinson", isChecking: true, correction: null });
    await accepted;
    expect(sent).toEqual(["Robert Patinson", "Robert Pattinson"]);
    expect(session.state.get()).toEqual({ text: "", isChecking: false, correction: null, entries: [{ text: "Robert Pattinson", ...ACCEPTED_PATTINSON }], latestAnswer: { sent: "Robert Pattinson", answer: ACCEPTED_PATTINSON } });
  });

  it("is dismissed by typing anything else, and Enter then submits what is typed", async () => {
    const { session, sent } = playWith({ "Robert Patinson": { result: "corrected", name: "Robert Pattinson" }, "Robert Plant": ACCEPTED_PLANT });
    await enter(session, "Robert Patinson");
    session.type("Robert Plant");
    expect(session.state.get().correction).toBeNull();
    await session.submit();
    expect(sent).toEqual(["Robert Patinson", "Robert Plant"]);
    expect(session.state.get().entries).toEqual([{ text: "Robert Plant", ...ACCEPTED_PLANT }]);
  });

  it("isn't offered once the player has typed something else while it was being checked", async () => {
    const { session, answers } = playHeld();
    session.type("Robert Patinson");
    const checked = session.submit();
    session.type("Ricky");
    answers[0]!({ result: "corrected", name: "Robert Pattinson" });
    await checked;
    expect(session.state.get()).toEqual({ text: "Ricky", isChecking: false, correction: null, entries: [], latestAnswer: null });
  });
});

describe("while an entry is being checked", () => {
  it("Enter again does nothing: one entry is checked at a time", async () => {
    const { session, answers } = playHeld();
    session.type("Robert Plant");
    const checked = session.submit();
    await session.submit();
    expect(answers).toHaveLength(1);
    answers[0]!(ACCEPTED_PLANT);
    await checked;
    expect(session.state.get().entries).toEqual([{ text: "Robert Plant", ...ACCEPTED_PLANT }]);
  });

  it("what is typed meanwhile stays for the next Enter", async () => {
    const { session, answers } = playHeld();
    session.type("Robert Plant");
    const checked = session.submit();
    session.type("Robert PlantRi");
    answers[0]!(ACCEPTED_PLANT);
    await checked;
    expect(session.state.get()).toMatchObject({ text: "Robert PlantRi", isChecking: false });
  });
});

describe("an entry that can't be taken", () => {
  it("is not sent when the input is empty", async () => {
    const { session, sent } = playWith({});
    await enter(session, "   ");
    expect(sent).toEqual([]);
    expect(session.state.get().isChecking).toBe(false);
  });

  it("is dropped when it came too late, with the input left as it is", async () => {
    const { session } = playWith({ "Robert Plant": { result: "too_late" } });
    await enter(session, "Robert Plant");
    expect(session.state.get()).toEqual({ text: "Robert Plant", isChecking: false, correction: null, entries: [], latestAnswer: { sent: "Robert Plant", answer: { result: "too_late" } } });
  });

  it("stays in the input when the check fails, to send again, and the failure reaches the caller", async () => {
    const { session, sent } = playWith({});
    session.type("Robert Plant");
    await expect(session.submit()).rejects.toThrow('no answer set for "Robert Plant"');
    expect(session.state.get()).toEqual({ text: "Robert Plant", isChecking: false, correction: null, entries: [], latestAnswer: null });
    expect(sent).toEqual(["Robert Plant"]);
  });
});

describe("a game picked up again", () => {
  it("lists the entries entered before, and adds new ones on top", async () => {
    const before = [{ text: "Robert Plant", ...ACCEPTED_PLANT }];
    const session = createPlaySession(async () => ACCEPTED_PATTINSON, before);
    expect(session.state.get().entries).toEqual(before);
    await enter(session, "Robert Pattinson");
    expect(foundEntries(session.state.get().entries).map((entry) => entry.label)).toEqual(["Robert Pattinson", "Robert Plant"]);
  });
});
