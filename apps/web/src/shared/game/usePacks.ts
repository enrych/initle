import type { PackSummary } from "@initle/core/client";
import { useEffect, useState } from "react";
import { api } from "../api/api";

// The built-in pack list only changes with a deploy, so one load per page load is enough.
let loadedPacks: PackSummary[] | null = null;

export function usePacks(): PackSummary[] {
  const [packs, setPacks] = useState<PackSummary[]>(loadedPacks ?? []);
  useEffect(() => {
    if (loadedPacks) return;
    api
      .packs()
      .then((r) => {
        loadedPacks = r.packs;
        setPacks(r.packs);
      })
      .catch((e) => console.warn("loading the pack list failed", e));
  }, []);
  return packs;
}
