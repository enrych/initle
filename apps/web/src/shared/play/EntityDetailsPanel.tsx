import type { EntityDetails, EntityId } from "@initle/core/client";
import { useEffect, useState } from "react";
import { api } from "../api/api";
import { errorMessage } from "../ui/errorMessage";

const DETAILS_NOT_LOADED = "Couldn't load this name. Try again.";

/** A Wikidata item's English Wikipedia article, by Wikidata's own redirect: we keep no article titles. */
const wikipediaUrl = (wikidataId: number) => `https://www.wikidata.org/wiki/Special:GoToLinkedPage/enwiki/Q${wikidataId}`;

type DetailsState = { status: "loading" } | { status: "loaded"; details: EntityDetails } | { status: "failed"; message: string };

/** What an entity in a reveal is, for learning: its label, what it is, its other aliases, and a way to read more. */
export function EntityDetailsPanel({ entityId }: { entityId: EntityId }) {
  const state = useEntityDetails(entityId);
  return (
    <div aria-live="polite" className="space-y-0.5 pb-1 text-xs font-semibold text-muted">
      {state.status === "loading" && <p>…</p>}
      {state.status === "failed" && <p>{state.message}</p>}
      {state.status === "loaded" && <EntityDetailsLines details={state.details} />}
    </div>
  );
}

function useEntityDetails(entityId: EntityId): DetailsState {
  const [state, setState] = useState<DetailsState>({ status: "loading" });
  useEffect(() => {
    let isCurrent = true;
    api
      .entityDetails(entityId)
      .then((details) => isCurrent && setState({ status: "loaded", details }))
      .catch((e: unknown) => isCurrent && setState({ status: "failed", message: errorMessage(e, DETAILS_NOT_LOADED) }));
    return () => {
      isCurrent = false;
    };
  }, [entityId]);
  return state;
}

function EntityDetailsLines({ details }: { details: EntityDetails }) {
  return (
    <>
      <p className="text-ink">{details.label}</p>
      <p>{details.entityClass}</p>
      {details.description !== null && <p>{details.description}</p>}
      {details.otherAliases.length > 0 && <p>Also: {otherAliasesText(details)}</p>}
      {details.wikidataId !== null && (
        <p>
          <a href={wikipediaUrl(details.wikidataId)} target="_blank" rel="noopener" className="underline underline-offset-4 hover:text-ink">
            Read on Wikipedia
          </a>
        </p>
      )}
    </>
  );
}

/** "Saint Augustine, St. Augustine +4 more": the other aliases the server listed, and how many it left out. */
function otherAliasesText({ otherAliases, moreOtherAliases }: Pick<EntityDetails, "otherAliases" | "moreOtherAliases">): string {
  const listed = otherAliases.join(", ");
  return moreOtherAliases > 0 ? `${listed} +${moreOtherAliases} more` : listed;
}
