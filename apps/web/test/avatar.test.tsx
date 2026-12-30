// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Avatar } from "../src/shared/ui/Avatar";
import { initialsOf } from "../src/shared/ui/initials";

const PHOTO = "https://lh3.googleusercontent.com/a/ada=s96-c";
const OTHER_PHOTO = "https://lh3.googleusercontent.com/a/ada-new=s96-c";

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  // React only flushes act() where this is set.
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const show = (name: string, photoUrl: string | null, label?: string) => act(() => root.render(<Avatar name={name} photoUrl={photoUrl} label={label} />));
const photo = () => container.querySelector("img");
/** The browser couldn't load the photo on screen. */
const failPhoto = () => act(() => void photo()!.dispatchEvent(new Event("error")));

describe("initialsOf", () => {
  it("is the first letter of the first and last words, in capitals", () => {
    expect(initialsOf("ada lovelace")).toBe("AL");
    expect(initialsOf("Ada King Lovelace")).toBe("AL");
    expect(initialsOf("  Bo  ")).toBe("B");
    expect(initialsOf("Émile zola")).toBe("ÉZ");
  });

  it("keeps a character outside the basic plane whole", () => {
    expect(initialsOf("🦊 Fox")).toBe("🦊F");
  });

  it("is empty for a name with no words", () => {
    expect(initialsOf("   ")).toBe("");
  });
});

describe("Avatar", () => {
  it("shows the name's initials when the player has no photo, with no image", () => {
    show("Ada Lovelace", null);
    expect(container.textContent).toBe("AL");
    expect(photo()).toBeNull();
  });

  it("shows the photo when the player has one, sent without a referrer, and not the initials", () => {
    show("Ada Lovelace", PHOTO);
    expect(photo()!.getAttribute("src")).toBe(PHOTO);
    expect(photo()!.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(container.textContent).toBe("");
  });

  it("falls back to the initials when the photo fails to load", () => {
    show("Ada Lovelace", PHOTO);
    failPhoto();
    expect(photo()).toBeNull();
    expect(container.textContent).toBe("AL");
  });

  it("tries a new photo after another one failed", () => {
    show("Ada Lovelace", PHOTO);
    failPhoto();
    show("Ada Lovelace", OTHER_PHOTO);
    expect(photo()!.getAttribute("src")).toBe(OTHER_PHOTO);
  });

  it("is decoration beside a name, and named where it stands alone", () => {
    show("Ada", null);
    expect(container.firstElementChild!.getAttribute("aria-hidden")).toBe("true");
    show("Ada", PHOTO, "Ada");
    expect(container.firstElementChild!.getAttribute("role")).toBe("img");
    expect(container.firstElementChild!.getAttribute("aria-label")).toBe("Ada");
  });
});
