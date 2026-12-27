import type { EntryResult } from "@initle/core/client";
import { describe, expect, it } from "vitest";
import { type PlaySession, createPlaySession, foundNames, notCountedTexts } from "../src/shared/play/play-session";

const PATTINSON = { nameId: 1, name: "Robert Pattinson" };
const PLANT = { nameId: 2, name: "Robert Plant" };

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
    const { session, sent } = playWith({ "Robert Plant": { result: "accepted", ...PLANT }, "robert pattinson": { result: "accepted", ...PATTINSON } });
    await enter(session, "  Robert Plant ");
    await enter(session, "robert pattinson");
    expect(sent).toEqual(["Robert Plant", "robert pattinson"]);
    expect(session.state.get()).toEqual({
      text: "",
      isChecking: false,
      correction: null,
      entries: [
        { kind: "found", ...PATTINSON },
        { kind: "found", ...PLANT },
      ],
    });
  });

  it("is checked along with the entries so far, for a game whose server keeps none", async () => {
    const seen: unknown[] = [];
    const session = createPlaySession(async (_text, entries) => {
      seen.push(entries);
      return { result: "accepted", ...PLANT };
    });
    await enter(session, "Robert Plant");
    await enter(session, "Robert Plant");
    expect(seen).toEqual([[], [{ kind: "found", ...PLANT }]]);
  });

  it("is marked already found the second time, and stays found once", async () => {
    const { session } = playWith({ "Robert Plant": { result: "accepted", ...PLANT }, "robert plant": { result: "already_found", ...PLANT } });
    await enter(session, "Robert Plant");
    await enter(session, "robert plant");
    const { entries, text } = session.state.get();
    expect(entries).toEqual([
      { kind: "already-found", name: "Robert Plant" },
      { kind: "found", ...PLANT },
    ]);
    expect(foundNames(entries)).toEqual([PLANT]);
    expect(notCountedTexts(entries)).toEqual([]);
    expect(text).toBe("");
  });
});

describe("an entry that isn't a name", () => {
  it("is kept as typed with a not-counted mark, and typing goes on from an empty input", async () => {
    const { session } = playWith({ "red panda": { result: "not_counted" }, "Robert Plant": { result: "accepted", ...PLANT } });
    await enter(session, "red panda");
    await enter(session, "Robert Plant");
    const { entries, text, correction } = session.state.get();
    expect(entries).toEqual([
      { kind: "found", ...PLANT },
      { kind: "not-counted", text: "red panda" },
    ]);
    expect(notCountedTexts(entries)).toEqual(["red panda"]);
    expect(foundNames(entries)).toEqual([PLANT]);
    expect({ text, correction }).toEqual({ text: "", correction: null });
  });

  it("is marked once however often it is typed", async () => {
    const { session } = playWith({ "red panda": { result: "not_counted" } });
    await enter(session, "red panda");
    await enter(session, "red panda");
    expect(session.state.get()).toMatchObject({ text: "", entries: [{ kind: "not-counted", text: "red panda" }] });
  });
});

describe("a correction", () => {
  const misspelt = () => playWith({ "Robert Patinson": { result: "corrected", name: "Robert Pattinson" }, "Robert Pattinson": { result: "accepted", ...PATTINSON } });

  it("is offered above the input, which keeps what was typed, and adds no entry", async () => {
    const { session } = misspelt();
    await enter(session, "Robert Patinson");
    expect(session.state.get()).toEqual({ text: "Robert Patinson", isChecking: false, correction: { typed: "Robert Patinson", name: "Robert Pattinson" }, entries: [] });
  });

  it("is accepted by Enter again: the corrected name goes into the input and is submitted", async () => {
    const { session, sent } = misspelt();
    await enter(session, "Robert Patinson");
    const accepted = session.submit();
    expect(session.state.get()).toMatchObject({ text: "Robert Pattinson", isChecking: true, correction: null });
    await accepted;
    expect(sent).toEqual(["Robert Patinson", "Robert Pattinson"]);
    expect(session.state.get()).toEqual({ text: "", isChecking: false, correction: null, entries: [{ kind: "found", ...PATTINSON }] });
  });

  it("is dismissed by typing anything else, and Enter then submits what is typed", async () => {
    const { session, sent } = playWith({ "Robert Patinson": { result: "corrected", name: "Robert Pattinson" }, "Robert Plant": { result: "accepted", ...PLANT } });
    await enter(session, "Robert Patinson");
    session.type("Robert Plant");
    expect(session.state.get().correction).toBeNull();
    await session.submit();
    expect(sent).toEqual(["Robert Patinson", "Robert Plant"]);
    expect(session.state.get().entries).toEqual([{ kind: "found", ...PLANT }]);
  });

  it("isn't offered once the player has typed something else while it was being checked", async () => {
    const { session, answers } = playHeld();
    session.type("Robert Patinson");
    const checked = session.submit();
    session.type("Ricky");
    answers[0]!({ result: "corrected", name: "Robert Pattinson" });
    await checked;
    expect(session.state.get()).toEqual({ text: "Ricky", isChecking: false, correction: null, entries: [] });
  });
});

describe("while an entry is being checked", () => {
  it("Enter again does nothing: one entry is checked at a time", async () => {
    const { session, answers } = playHeld();
    session.type("Robert Plant");
    const checked = session.submit();
    await session.submit();
    expect(answers).toHaveLength(1);
    answers[0]!({ result: "accepted", ...PLANT });
    await checked;
    expect(session.state.get().entries).toEqual([{ kind: "found", ...PLANT }]);
  });

  it("what is typed meanwhile stays for the next Enter", async () => {
    const { session, answers } = playHeld();
    session.type("Robert Plant");
    const checked = session.submit();
    session.type("Robert PlantRi");
    answers[0]!({ result: "accepted", ...PLANT });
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
    expect(session.state.get()).toEqual({ text: "Robert Plant", isChecking: false, correction: null, entries: [] });
  });

  it("stays in the input when the check fails, to send again, and the failure reaches the caller", async () => {
    const { session, sent } = playWith({});
    session.type("Robert Plant");
    await expect(session.submit()).rejects.toThrow('no answer set for "Robert Plant"');
    expect(session.state.get()).toEqual({ text: "Robert Plant", isChecking: false, correction: null, entries: [] });
    expect(sent).toEqual(["Robert Plant"]);
  });
});

describe("a game resumed with the player's earlier entries", () => {
  it("lists them, counts their names once, and marks a text that didn't count once", async () => {
    const earlier = [{ kind: "found" as const, ...PLANT }, { kind: "not-counted" as const, text: "red panda" }];
    const session = createPlaySession(async () => ({ result: "not_counted" }), earlier);
    await enter(session, "red panda");
    expect(session.state.get().entries).toEqual(earlier);
    expect(foundNames(session.state.get().entries)).toEqual([PLANT]);
  });
});
