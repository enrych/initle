import { CONFIG, type RoundType } from "@initle/core/client";
import type { RefObject } from "react";
import { cn } from "../ui/cn";
import { Button, Spinner } from "../ui/ui";

type Props = {
  text: string;
  onTextChange: (text: string) => void;
  onSend: () => void;
  placeholder: string;
  tone: RoundType;
  /** Each change replays the "wrong" shake. */
  shake: number;
  inputRef: RefObject<HTMLInputElement | null>;
  busy?: boolean;
  /** "lg" for the room's Play screen, where the guess box is the whole screen's focus. */
  size?: "md" | "lg";
  autoFocus?: boolean;
};

/** The guess box with its send button. The caller owns the text, so it can clear only what was sent. */
export function GuessForm({ text, onTextChange, onSend, placeholder, tone, shake, inputRef, busy = false, size = "md", autoFocus }: Props) {
  return (
    <form
      key={shake}
      onSubmit={(e) => {
        e.preventDefault();
        onSend();
      }}
      className={cn("flex gap-2", shake && "animate-shake")}
    >
      <input
        ref={inputRef}
        value={text}
        onChange={(e) => onTextChange(e.target.value.slice(0, CONFIG.GUESS_MAX))}
        placeholder={placeholder}
        aria-label="Your guess"
        autoComplete="off"
        autoCorrect="on"
        enterKeyHint="send"
        autoFocus={autoFocus}
        className={cn("field w-full px-4 text-lg", size === "lg" ? "h-16" : "h-14")}
      />
      <Button type="submit" variant={tone} size="lg" disabled={busy || !text.trim()} aria-label="Send guess">
        {busy ? <Spinner /> : "↵"}
      </Button>
    </form>
  );
}
