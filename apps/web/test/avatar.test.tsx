// @vitest-environment happy-dom
import { type Avatar as PlayerAvatar, emojiAvatar } from "@initle/core/client";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Avatar } from "../src/shared/ui/Avatar";

const PHOTO = "https://lh3.googleusercontent.com/a/ada=s96-c";
const OTHER_PHOTO = "https://lh3.googleusercontent.com/a/ada-new=s96-c";
const photoAvatar = (photoUrl: string): PlayerAvatar => ({ kind: "photo", photoUrl, emoji: "🦊" });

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

const show = (avatar: PlayerAvatar, label?: string) => act(() => root.render(<Avatar avatar={avatar} label={label} />));
const photo = () => container.querySelector("img");
/** The browser couldn't load the photo on screen. */
const failPhoto = () => act(() => void photo()!.dispatchEvent(new Event("error")));

describe("Avatar", () => {
  it("shows an emoji avatar as its emoji, with no image", () => {
    show(emojiAvatar("🐼"));
    expect(container.textContent).toBe("🐼");
    expect(photo()).toBeNull();
  });

  it("shows a photo avatar as its photo, sent without a referrer, and not the emoji", () => {
    show(photoAvatar(PHOTO));
    expect(photo()!.getAttribute("src")).toBe(PHOTO);
    expect(photo()!.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(container.textContent).toBe("");
  });

  it("falls back to the emoji when the photo fails to load", () => {
    show(photoAvatar(PHOTO));
    failPhoto();
    expect(photo()).toBeNull();
    expect(container.textContent).toBe("🦊");
  });

  it("tries a new photo after another one failed", () => {
    show(photoAvatar(PHOTO));
    failPhoto();
    show(photoAvatar(OTHER_PHOTO));
    expect(photo()!.getAttribute("src")).toBe(OTHER_PHOTO);
  });

  it("is decoration beside a name, and named where it stands alone", () => {
    show(emojiAvatar("🐼"));
    expect(container.firstElementChild!.getAttribute("aria-hidden")).toBe("true");
    show(photoAvatar(PHOTO), "Ada");
    expect(container.firstElementChild!.getAttribute("role")).toBe("img");
    expect(container.firstElementChild!.getAttribute("aria-label")).toBe("Ada");
  });
});
