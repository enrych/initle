import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router";
import { router } from "./App";
import "./index.css";
import { initPush } from "./lib/push";
import { registerApp } from "./lib/pwa";
import { touchPresence } from "./lib/social";

registerApp();
initPush();
touchPresence();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
