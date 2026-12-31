// @vitest-environment happy-dom
// How a reveal lists an entity, in the Daily, Solo and rooms: as a chip with the alias that fits the initials, its
// details (its label, what it is, a few other aliases) and its report a tap away, the details read only then.
import type { EntityDetails, RoundsView } from "@initle/core/client";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NobodyFound } from "../src/features/room/RoundResults";
import { api } from "../src/shared/api/api";
import { ApiError } from "../src/shared/api/http";
import { RevealLists } from "../src/shared/play/RevealLists";

vi.mock("../src/shared/api/api", () => ({ api: { entityDetails: vi.fn() } }));

const AUGUSTINE = { entityId: 1, alias: "Saint Augustine", entityClass: "person" };
const SPOTIFY = { entityId: 2, alias: "Spotify", entityClass: "software" };
const AMIDALA = { entityId: 3, alias: "Senator Amidala", entityClass: "character" };
const AUGUSTINE_DETAILS: EntityDetails = {
  label: "Augustine of Hippo",
  entityClass: "person",
  description: "Bishop and theologian (354–430)",
  otherAliases: ["Saint Augustine", "St. Augustine"],
  moreOtherAliases: 0,
  wikidataId: 8018,
};
/** Details with nothing but what every entity has. */
const bareDetails = (label: string): EntityDetails => ({ label, entityClass: "company", description: null, otherAliases: [], moreOtherAliases: 0, wikidataId: 1 });

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(api.entityDetails).mockReset();
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const sectionOf = (title: string) => container.querySelector(`section[aria-label="${title}"]`)!;
/** The names a list shows, one per chip. */
const namesIn = (title: string) => [...sectionOf(title).querySelectorAll("li button[aria-expanded]")].map((button) => button.textContent);
const nameButton = (alias: string) => [...container.querySelectorAll("button[aria-expanded]")].find((button) => button.textContent === alias) as HTMLButtonElement;
const open = (alias: string) => act(async () => nameButton(alias).click());
const details = () => container.querySelector("[aria-live]");
/** The open details, a line each. */
const detailsLines = () => [...(details()?.children ?? [])].map((line) => line.textContent);
const reportButtons = () => [...container.querySelectorAll("li button:not([aria-expanded])")].map((button) => button.getAttribute("aria-label"));

const showFound = () => act(() => root.render(<RevealLists found={[{ ...AUGUSTINE, receipt: "r" }, { ...SPOTIFY, receipt: "s" }]} notCounted={[]} missed={[AMIDALA]} onReport={async () => {}} />));

describe("a reveal's names", () => {
  it("are the aliases that fit the initials, and nothing else, in every list", () => {
    showFound();
    expect(namesIn("Your names")).toEqual(["Saint Augustine", "Spotify"]);
    expect(namesIn("Famous ones you missed")).toEqual(["Senator Amidala"]);
    expect(container.textContent).not.toContain("Augustine of Hippo");
    expect(container.textContent).not.toContain("Padmé");
    expect(reportButtons()).toEqual([]);
    expect(api.entityDetails).not.toHaveBeenCalled();
  });

  it("offer a found name's report in its details, and none for a missed one", async () => {
    vi.mocked(api.entityDetails).mockResolvedValue(AUGUSTINE_DETAILS);
    showFound();
    await open("Saint Augustine");
    expect(reportButtons()).toEqual(["Shouldn't count: Saint Augustine"]);
    await open("Saint Augustine");
    await open("Senator Amidala");
    expect(reportButtons()).toEqual([]);
  });

  it("offer an entry that didn't count its report a tap away", async () => {
    act(() => root.render(<RevealLists found={[]} notCounted={[{ text: "Qwerty", result: "not_counted", receipt: "q" }]} missed={[]} onReport={async () => {}} />));
    expect(namesIn("Didn't count")).toEqual(["Qwerty"]);
    expect(reportButtons()).toEqual([]);
    await open("Qwerty");
    expect(reportButtons()).toEqual(["Should count: Qwerty"]);
    expect(api.entityDetails).not.toHaveBeenCalled();
  });

  it("list at most the other aliases the server sends, and how many more there are", async () => {
    vi.mocked(api.entityDetails).mockResolvedValue({ ...AUGUSTINE_DETAILS, otherAliases: ["Saint Augustine", "St. Augustine", "Austin"], moreOtherAliases: 4 });
    showFound();
    await open("Saint Augustine");
    expect(detailsLines()).toContain("Also: Saint Augustine, St. Augustine, Austin +4 more");
  });

  it("are buttons named for the details they open, marked as opening them", async () => {
    vi.mocked(api.entityDetails).mockResolvedValue(AUGUSTINE_DETAILS);
    showFound();
    const button = nameButton("Saint Augustine");
    expect(button.getAttribute("type")).toBe("button");
    expect(button.getAttribute("aria-label")).toBe("Details: Saint Augustine");
    expect(button.querySelector("svg[aria-hidden]")).not.toBeNull();
    expect(nameButton("Senator Amidala").getAttribute("aria-label")).toBe("Details: Senator Amidala");
  });

  it("open to the entity's details when tapped, read then and not before, and close again", async () => {
    vi.mocked(api.entityDetails).mockResolvedValue(AUGUSTINE_DETAILS);
    showFound();
    await open("Saint Augustine");
    expect(api.entityDetails).toHaveBeenCalledWith(AUGUSTINE.entityId);
    expect(nameButton("Saint Augustine").getAttribute("aria-expanded")).toBe("true");
    expect(detailsLines()).toEqual(["Augustine of Hippo", "person", "Bishop and theologian (354–430)", "Also: Saint Augustine, St. Augustine", "Read on Wikipedia"]);
    const link = details()!.querySelector("a")!;
    expect(link.getAttribute("href")).toBe("https://www.wikidata.org/wiki/Special:GoToLinkedPage/enwiki/Q8018");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener");
    await open("Saint Augustine");
    expect(nameButton("Saint Augustine").getAttribute("aria-expanded")).toBe("false");
    expect(details()).toBeNull();
  });

  it("leave out the lines an entity has nothing for", async () => {
    vi.mocked(api.entityDetails).mockResolvedValue(bareDetails("Spotify"));
    showFound();
    await open("Spotify");
    expect(detailsLines()).toEqual(["Spotify", "company", "Read on Wikipedia"]);
  });

  it("have no Wikipedia link for an entity added by hand", async () => {
    vi.mocked(api.entityDetails).mockResolvedValue({ ...bareDetails("Spotify"), wikidataId: null });
    showFound();
    await open("Spotify");
    expect(detailsLines()).toEqual(["Spotify", "company"]);
  });

  it("say so when the details couldn't be read", async () => {
    vi.mocked(api.entityDetails).mockRejectedValue(new ApiError("You're offline."));
    showFound();
    await open("Senator Amidala");
    expect(detailsLines()).toEqual(["You're offline."]);
  });

  it("open the same way among the names nobody in a room found", async () => {
    vi.mocked(api.entityDetails).mockResolvedValue({ ...bareDetails("Padmé Amidala"), entityClass: "character", description: "Star Wars character" });
    const reveal: NonNullable<RoundsView["reveal"]> = { names: [], misses: [AMIDALA, SPOTIFY], pointsByPlayer: {} };
    act(() => root.render(<NobodyFound view={{ players: [], me: null, reveal }} />));
    expect(namesIn("Famous ones nobody found")).toEqual(["Senator Amidala", "Spotify"]);
    await open("Senator Amidala");
    expect(detailsLines()).toEqual(["Padmé Amidala", "character", "Star Wars character", "Read on Wikipedia"]);
  });
});
