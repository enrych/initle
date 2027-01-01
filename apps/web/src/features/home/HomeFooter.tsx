import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { api } from "../../shared/api/api";
import { HowToPlaySheet } from "../../shared/game/HowToPlaySheet";
import { loadDailySeconds } from "../daily";
import { useInstall } from "../../shared/pwa/pwa";
import { stagePath } from "../../shared/routing/routes";
import { errorMessage } from "../../shared/ui/errorMessage";
import { toast } from "../../shared/ui/Toasts";
import { Modal } from "../../shared/ui/ui";
import { FeedbackSheet } from "../feedback";

/** How to play, hosting on a TV, installing, privacy, about. */
export function HomeFooter() {
  const navigate = useNavigate();
  const [howTo, setHowTo] = useState(false);
  const install = useInstall();
  const [installHelp, setInstallHelp] = useState(false);
  const [feedback, setFeedback] = useState(false);
  return (
    <>
      <nav className="mt-auto flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-sm font-extrabold text-muted">
        <button onClick={() => setHowTo(true)} className="underline-offset-4 hover:text-ink hover:underline">
          How to play
        </button>
        <button
          onClick={async () => {
            try {
              const { code } = await api.createRoom();
              navigate(stagePath(code));
            } catch (e) {
              toast(errorMessage(e), "bad");
            }
          }}
          className="underline-offset-4 hover:text-ink hover:underline"
        >
          Host on a TV
        </button>
        {install.available && (
          <button onClick={async () => (await install.prompt()) || setInstallHelp(true)} className="underline-offset-4 hover:text-ink hover:underline">
            Install the app
          </button>
        )}
        <button onClick={() => setFeedback(true)} className="underline-offset-4 hover:text-ink hover:underline">
          Send feedback
        </button>
        <Link to="/privacy" className="underline-offset-4 hover:text-ink hover:underline">
          Privacy
        </Link>
        <Link to="/about" className="underline-offset-4 hover:text-ink hover:underline">
          About
        </Link>
      </nav>
      <Modal open={installHelp} onClose={() => setInstallHelp(false)} title="Install Initle">
        <ol className="list-decimal space-y-2 pl-6 text-left">
          {install.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <p className="mt-3 text-sm text-muted">Initle then opens full screen from its own icon, like any other app. It's free and takes almost no space.</p>
      </Modal>

      <FeedbackSheet open={feedback} onClose={() => setFeedback(false)} />

      <HowToPlaySheet open={howTo} onClose={() => setHowTo(false)} loadDailySeconds={loadDailySeconds} />
    </>
  );
}
