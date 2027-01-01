import { useState } from "react";
import { Modal } from "../ui/ui";
import { HowToPlay } from "./HowToPlay";
import { HowToPlayGuide } from "./HowToPlayGuide";

/** How to play, the full rules, with the guide a tap away: watching it takes the sheet's place until it closes. */
export function HowToPlaySheet({ open, onClose, loadDailySeconds }: { open: boolean; onClose: () => void; loadDailySeconds: () => Promise<number | null> }) {
  const [isGuideOpen, setIsGuideOpen] = useState(false);
  return (
    <>
      <Modal open={open && !isGuideOpen} onClose={onClose} title="How to play">
        <HowToPlay onWatchGuide={() => setIsGuideOpen(true)} />
      </Modal>
      <HowToPlayGuide open={open && isGuideOpen} onClose={() => setIsGuideOpen(false)} loadDailySeconds={loadDailySeconds} />
    </>
  );
}
