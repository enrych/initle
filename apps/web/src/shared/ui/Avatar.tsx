import type { Avatar as PlayerAvatar } from "@initle/core/client";
import { type CSSProperties, useState } from "react";
import { cn } from "./cn";

type AvatarProps = {
  avatar: PlayerAvatar;
  /** The box: its size and, for an emoji, the font size. An emoji sits in its middle; a photo fills it. */
  className?: string;
  style?: CSSProperties;
  /** Who this is, where no name stands beside the avatar. Without it the avatar is decoration to a screen reader. */
  label?: string;
};

/** A player's avatar: their photo or their emoji, and their emoji too when the photo doesn't load. */
export function Avatar({ avatar, className, style, label }: AvatarProps) {
  const [failedPhotoUrl, setFailedPhotoUrl] = useState<string | null>(null);
  const photoUrl = avatar.kind === "photo" && avatar.photoUrl !== failedPhotoUrl ? avatar.photoUrl : null;
  const naming = label ? { role: "img", "aria-label": label } : { "aria-hidden": true };
  return (
    <span className={cn("inline-flex shrink-0 items-center justify-center", className)} style={style} {...naming}>
      {photoUrl ? (
        // No referrer: Google's photo host learns nothing of the page the photo is shown on, not even this site.
        <img src={photoUrl} alt="" referrerPolicy="no-referrer" onError={() => setFailedPhotoUrl(photoUrl)} className="h-full w-full rounded-full object-cover" />
      ) : (
        avatar.emoji
      )}
    </span>
  );
}
