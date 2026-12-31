import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router";
import { router } from "./App";
import "./index.css";
import { forgetPlayerSavedByEarlierBuilds, startPlayer } from "./shared/player/player";
import { initPush } from "./features/notifications/push";
import { registerApp } from "./shared/pwa/pwa";
import { forgetOldDailyGames } from "./features/daily/old-daily-games";
import { forgetDeviceStreakCopy } from "./features/daily/streak";
import { forgetOldSoloRun } from "./features/solo/old-solo-run";

registerApp();
forgetDeviceStreakCopy();
forgetOldDailyGames();
forgetOldSoloRun();
forgetPlayerSavedByEarlierBuilds();
startPlayer();
initPush();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
