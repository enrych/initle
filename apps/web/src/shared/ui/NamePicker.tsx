import { CONFIG } from "@initle/core/client";
import { Button, Spinner } from "./ui";

export const NAME_MISSING = "Pick a name first";

export function NamePicker({
  name,
  onName,
  autoFocus,
  onSave,
  saving,
}: {
  name: string;
  onName: (v: string) => void;
  autoFocus?: boolean;
  /** When set, a Save button shows next to the name (Enter saves too). */
  onSave?: () => void;
  saving?: boolean;
}) {
  return (
    <div className="flex gap-2">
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
  );
}
