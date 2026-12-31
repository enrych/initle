// @vitest-environment happy-dom
// What kinds of things a player named, as every reveal (the Daily, Solo, a player's own in a room) sums them up above
// their names: the commonest entity classes, with how many of each.
import type { FoundEntity } from "@initle/core/client";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RevealLists } from "../src/shared/play/RevealLists";

let container: HTMLElement;
let root: Root;
let nextEntityId = 0;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

/** `count` names found of `entityClass`. */
const foundOf = (entityClass: string, count: number): FoundEntity[] =>
  Array.from({ length: count }, () => {
    const entityId = ++nextEntityId;
    return { entityId, label: `Name ${entityId}`, alias: `Name ${entityId}`, entityClass, receipt: `r${entityId}` };
  });

const showReveal = (found: FoundEntity[]) => act(() => root.render(<RevealLists found={found} notCounted={[]} missed={foundOf("film", 2)} onReport={async () => {}} />));
const summary = () => container.querySelector('section[aria-label="What you named"]')?.textContent ?? null;

describe("a reveal's summary of what the player named", () => {
  it("lists the commonest classes first, with their counts, in plural words", () => {
    showReveal([...foundOf("city", 2), ...foundOf("film", 4), ...foundOf("person", 3)]);
    expect(summary()).toBe("4 films · 3 people · 2 cities");
  });

  it("shows only the top three classes", () => {
    showReveal([...foundOf("film", 3), ...foundOf("song", 1), ...foundOf("person", 2), ...foundOf("band", 2)]);
    expect(summary()).toBe("3 films · 2 people · 2 bands");
  });

  it("names a class of one in the singular", () => {
    showReveal([...foundOf("person", 1), ...foundOf("tv series", 1)]);
    expect(summary()).toBe("1 person · 1 TV series");
  });

  it("calls a class it has no words for a thing", () => {
    showReveal([...foundOf("volcano", 2), ...foundOf("other", 1)]);
    expect(summary()).toBe("2 things · 1 other thing");
  });

  it("is left out when the player found nothing, whatever they missed", () => {
    showReveal([]);
    expect(summary()).toBeNull();
  });
});
