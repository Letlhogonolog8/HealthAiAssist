import { useEffect } from "react";

const SITE = "HealthAI Assistant";

/**
 * Sets the browser-tab title for a page. index.html carried one title for every
 * route ("MedAI - Comprehensive Cancer Detection Platform"), which named a
 * product that does not exist and a capability the system does not have.
 */
export function usePageTitle(page?: string) {
  useEffect(() => {
    document.title = page ? `${page} · ${SITE}` : `${SITE} · Screening triage for clinician review`;
  }, [page]);
}
