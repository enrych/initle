import { AVATARS, CONFIG } from "@initle/core/client";
import { useState } from "react";
import { cn } from "../lib/cn";
import { Button, Spinner } from "./ui";

export const NAME_MISSING = "Pick a name first";

export function NameAvatarPicker({
  name,
  avatar,
  onName,
  onAvatar,
  autoFocus,
  onSave,
  saving,
}: {
  name: string;
  avatar: string;
  onName: (v: string) => void;
  onAvatar: (v: string) => void;
  autoFocus?: boolean;
  /** When set, a Save button shows next to the name (Enter saves too). */
  onSave?: () => void;
  saving?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="btn3d flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-surface-2 text-3xl"
          aria-label="Change avatar"
          aria-expanded={open}
        >
          {avatar}
        </button>
        <input
          value={name}
          onChange={(e) => onName(e.target.value.slice(0, CONFIG.NAME_MAX))}
          placeholder="Your name"
          aria-label="Your name"
          autoFocus={autoFocus}
          autoComplete="nickname"
          maxLength={CONFIG.NAME_MAX}
          enterKeyHint={onSave ? "done" : undefined}
          onKeyDown={(e) => {
            if (onSave && e.key === "Enter") {
              e.preventDefault();
              onSave();
            }
          }}
          className="h-14 w-full min-w-0 rounded-2xl field px-4 text-lg"
        />
        {onSave && (
          <Button type="button" variant="secondary" className="h-14 shrink-0 px-4" onClick={onSave} disabled={saving}>
            {saving ? <Spinner /> : "Save"}
          </Button>
        )}
      </div>
      {open && (
        <div className="panel-sm grid grid-cols-8 gap-1 p-2" role="radiogroup" aria-label="Avatar">
          {AVATARS.map((a) => (
            <button
              key={a}
              type="button"
              role="radio"
              aria-checked={a === avatar}
              onClick={() => {
                onAvatar(a);
                setOpen(false);
              }}
              className={cn("flex h-10 items-center justify-center rounded-xl text-2xl transition hover:bg-white/10", a === avatar && "bg-set ring-[3px] ring-outline")}
            >
              {a}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
