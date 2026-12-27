import type { NameDetails, NameId } from "@initle/core/client";
import { useEffect, useState } from "react";
import { api } from "../api/api";
import { errorMessage } from "../ui/errorMessage";

const DETAILS_NOT_LOADED = "Couldn't load this name. Try again.";
const COUNTRY_NAMES = new Intl.DisplayNames(["en"], { type: "region" });

/** A Wikidata item's English Wikipedia article, by Wikidata's own redirect: the index keeps no article titles. */
const wikipediaUrl = (wikidataId: number) => `https://www.wikidata.org/wiki/Special:GoToLinkedPage/enwiki/Q${wikidataId}`;

type DetailsState = { status: "loading" } | { status: "loaded"; details: NameDetails } | { status: "failed"; message: string };

/** What a name in a reveal is, for learning: its own name, what it is, its other names, and a way to read more. */
export function NameDetailsPanel({ nameId }: { nameId: NameId }) {
  const state = useNameDetails(nameId);
  return (
    <div aria-live="polite" className="space-y-0.5 pb-1 text-xs font-semibold text-muted">
      {state.status === "loading" && <p>…</p>}
      {state.status === "failed" && <p>{state.message}</p>}
      {state.status === "loaded" && <NameDetailsLines details={state.details} />}
    </div>
  );
}

function useNameDetails(nameId: NameId): DetailsState {
  const [state, setState] = useState<DetailsState>({ status: "loading" });
  useEffect(() => {
    let isCurrent = true;
    api
      .nameDetails(nameId)
      .then((details) => isCurrent && setState({ status: "loaded", details }))
      .catch((e: unknown) => isCurrent && setState({ status: "failed", message: errorMessage(e, DETAILS_NOT_LOADED) }));
    return () => {
      isCurrent = false;
    };
  }, [nameId]);
  return state;
}

function NameDetailsLines({ details }: { details: NameDetails }) {
  const kindAndYear = joinKnown([details.kind, details.year === null ? null : formatYear(details.year)]);
  return (
    <>
      <p className="text-ink">{details.name}</p>
      {kindAndYear !== null && <p>{kindAndYear}</p>}
      {details.country !== null && <p>{COUNTRY_NAMES.of(details.country)}</p>}
      {details.description !== null && <p>{details.description}</p>}
      {details.otherNames.length > 0 && <p>Also: {details.otherNames.join(", ")}</p>}
      <p>
        <a href={wikipediaUrl(details.wikidataId)} target="_blank" rel="noopener" className="underline underline-offset-4 hover:text-ink">
          Read on Wikipedia
        </a>
      </p>
    </>
  );
}

/** "film · 2010": the parts known, in order; null when none is. */
function joinKnown(parts: (string | null)[]): string | null {
  const known = parts.filter((part) => part !== null);
  return known.length > 0 ? known.join(" · ") : null;
}

/** A year as a reader says it: "354", "44 BC". */
const formatYear = (year: number) => (year < 0 ? `${-year} BC` : String(year));
