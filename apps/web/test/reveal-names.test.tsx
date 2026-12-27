// @vitest-environment happy-dom
// How a reveal lists a name, in the Daily, Solo and rooms: as the spelling that fits the initials, with its details
// (its own name, what it is, its other names) a tap away, read from the server only then.
import type { NameDetails, RoundsView } from "@initle/core/client";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NobodyFound } from "../src/features/room/RoundResults";
import { api } from "../src/shared/api/api";
import { ApiError } from "../src/shared/api/http";
import { RevealLists } from "../src/shared/play/RevealLists";

vi.mock("../src/shared/api/api", () => ({ api: { nameDetails: vi.fn() } }));

const AUGUSTINE = { nameId: 1, name: "Augustine of Hippo", spelling: "Saint Augustine" };
const SPOTIFY = { nameId: 2, name: "Spotify", spelling: "Spotify" };
const AMIDALA = { nameId: 3, name: "Padmé Amidala", spelling: "Senator Amidala" };
const AUGUSTINE_DETAILS: NameDetails = {
  name: "Augustine of Hippo",
  kind: "person",
  year: 354,
  country: "DZ",
  description: "Bishop and theologian (354–430)",
  otherNames: ["Saint Augustine", "St. Augustine"],
  wikidataId: 8018,
};
/** Details the index knows nothing more of. */
const bareDetails = (name: string): NameDetails => ({ name, kind: null, year: null, country: null, description: null, otherNames: [], wikidataId: 1 });

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(api.nameDetails).mockReset();
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const sectionOf = (title: string) => container.querySelector(`section[aria-label="${title}"]`)!;
/** The names a list shows, one per row. */
const namesIn = (title: string) => [...sectionOf(title).querySelectorAll("li button[aria-expanded]")].map((button) => button.textContent);
const nameButton = (spelling: string) => [...container.querySelectorAll("button[aria-expanded]")].find((button) => button.textContent === spelling) as HTMLButtonElement;
const open = (spelling: string) => act(async () => nameButton(spelling).click());
const details = () => container.querySelector("[aria-live]");
/** The open details, a line each. */
const detailsLines = () => [...(details()?.children ?? [])].map((line) => line.textContent);

const showFound = () => act(() => root.render(<RevealLists found={[{ ...AUGUSTINE, receipt: "r" }, { ...SPOTIFY, receipt: "s" }]} notCounted={[]} missed={[AMIDALA]} onReport={async () => {}} />));

describe("a reveal's names", () => {
  it("are the spellings that fit the initials, and nothing else, in every list", () => {
    showFound();
    expect(namesIn("Your names")).toEqual(["Saint Augustine", "Spotify"]);
    expect(namesIn("Famous ones you missed")).toEqual(["Senator Amidala"]);
    expect(container.textContent).not.toContain("Augustine of Hippo");
    expect(container.textContent).not.toContain("Padmé");
    expect(container.querySelector("li button:not([aria-expanded])")!.getAttribute("aria-label")).toBe("Shouldn't count: Saint Augustine");
    expect(api.nameDetails).not.toHaveBeenCalled();
  });

  it("open to the name's details when tapped, read then and not before, and close again", async () => {
    vi.mocked(api.nameDetails).mockResolvedValue(AUGUSTINE_DETAILS);
    showFound();
    await open("Saint Augustine");
    expect(api.nameDetails).toHaveBeenCalledWith(AUGUSTINE.nameId);
    expect(nameButton("Saint Augustine").getAttribute("aria-expanded")).toBe("true");
    expect(detailsLines()).toEqual(["Augustine of Hippo", "person · 354", "Algeria", "Bishop and theologian (354–430)", "Also: Saint Augustine, St. Augustine", "Read on Wikipedia"]);
    const link = details()!.querySelector("a")!;
    expect(link.getAttribute("href")).toBe("https://www.wikidata.org/wiki/Special:GoToLinkedPage/enwiki/Q8018");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener");
    await open("Saint Augustine");
    expect(nameButton("Saint Augustine").getAttribute("aria-expanded")).toBe("false");
    expect(details()).toBeNull();
  });

  it("show a year before the common era as BC, and a kind or a year alone", async () => {
    vi.mocked(api.nameDetails).mockResolvedValue({ ...bareDetails("Spotify"), year: -44 });
    showFound();
    await open("Spotify");
    expect(detailsLines()).toEqual(["Spotify", "44 BC", "Read on Wikipedia"]);
    await open("Spotify");
    vi.mocked(api.nameDetails).mockResolvedValue({ ...bareDetails("Spotify"), kind: "company" });
    await open("Spotify");
    expect(detailsLines()).toEqual(["Spotify", "company", "Read on Wikipedia"]);
  });

  it("leave out the lines a name has nothing for", async () => {
    vi.mocked(api.nameDetails).mockResolvedValue(bareDetails("Spotify"));
    showFound();
    await open("Spotify");
    expect(detailsLines()).toEqual(["Spotify", "Read on Wikipedia"]);
  });

  it("say so when the details couldn't be read", async () => {
    vi.mocked(api.nameDetails).mockRejectedValue(new ApiError("You're offline."));
    showFound();
    await open("Senator Amidala");
    expect(detailsLines()).toEqual(["You're offline."]);
  });

  it("open the same way among the names nobody in a room found", async () => {
    vi.mocked(api.nameDetails).mockResolvedValue({ ...bareDetails("Padmé Amidala"), kind: "character", description: "Star Wars character" });
    const reveal: NonNullable<RoundsView["reveal"]> = { names: [], misses: [AMIDALA, SPOTIFY], pointsByPlayer: {} };
    act(() => root.render(<NobodyFound view={{ players: [], me: null, reveal }} />));
    expect(namesIn("Famous ones nobody found")).toEqual(["Senator Amidala", "Spotify"]);
    await open("Senator Amidala");
    expect(detailsLines()).toEqual(["Padmé Amidala", "character", "Star Wars character", "Read on Wikipedia"]);
  });
});
