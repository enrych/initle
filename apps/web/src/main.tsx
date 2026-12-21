import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router";
import { router } from "./App";
import "./index.css";
import { startPlayer } from "./lib/player";
import { initPush } from "./lib/push";
import { registerApp } from "./lib/pwa";
import { forgetDeviceStreakCopy } from "./lib/streak";

registerApp();
forgetDeviceStreakCopy();
startPlayer();
initPush();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
