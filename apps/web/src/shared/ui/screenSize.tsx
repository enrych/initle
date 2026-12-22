import { createContext, useContext, type ReactNode } from "react";

type ScreenSize = "phone" | "stage";

const ScreenSizeContext = createContext<ScreenSize>("phone");

/** Everything inside renders for the big shared screen (a TV or laptop): larger, and with nothing to tap. */
export function StageScreen({ children }: { children: ReactNode }) {
  return <ScreenSizeContext.Provider value="stage">{children}</ScreenSizeContext.Provider>;
}

export function useOnStage(): boolean {
  return useContext(ScreenSizeContext) === "stage";
}
