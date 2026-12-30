import { useState } from "react";
import { cn } from "./cn";
import { initialsOf } from "./initials";

/** The discs behind initials: a name always gets the same one. */
const DISC_COLOURS = ["#3f8cff", "#ff4fa0", "#ffc531", "#3ee07f", "#9b6bff", "#ff8a3d", "#2fd1d1", "#ff6b6b"];

type AvatarProps = {
  /** The player's name: their initials show when there is no photo. */
  name: string;
  /** The photo of their sign-in; null: none. */
  photoUrl: string | null;
  /** The box: its size and the initials' font size. The initials sit in its middle on a disc; a photo fills it. */
  className?: string;
  /** Who this is, where no name stands beside the avatar. Without it the avatar is decoration to a screen reader. */
  label?: string;
};

/** A player's avatar: their photo, or their name's initials when they have none or it doesn't load. */
export function Avatar({ name, photoUrl, className, label }: AvatarProps) {
  const [failedPhotoUrl, setFailedPhotoUrl] = useState<string | null>(null);
  const shownPhotoUrl = photoUrl && photoUrl !== failedPhotoUrl ? photoUrl : null;
  const naming = label ? { role: "img", "aria-label": label } : { "aria-hidden": true };
  return (
    <span
      className={cn("inline-flex shrink-0 items-center justify-center rounded-full font-display leading-none text-outline", className)}
      style={shownPhotoUrl ? undefined : { background: discColourOf(name) }}
      {...naming}
    >
      {shownPhotoUrl ? (
        // No referrer: Google's photo host learns nothing of the page the photo is shown on, not even this site.
        <img src={shownPhotoUrl} alt="" referrerPolicy="no-referrer" onError={() => setFailedPhotoUrl(shownPhotoUrl)} className="h-full w-full rounded-full object-cover" />
      ) : (
        initialsOf(name)
      )}
    </span>
  );
}

function discColourOf(name: string): string {
  let hash = 0;
  for (const character of name) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return DISC_COLOURS[hash % DISC_COLOURS.length]!;
}
