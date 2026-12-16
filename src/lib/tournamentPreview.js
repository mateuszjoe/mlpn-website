import { withAppBasePath } from './appPaths';
import config from "../data/tournamentPreviewConfig.json";
import paths from './catalogPaths.json';

export const TOURNAMENT_PUBLIC_SLUG = paths.tournaments;
export const TOURNAMENT_PUBLIC_CONTEXT = "tournaments";
export const TOURNAMENT_PREVIEW_SLUG = config.slug;
export const TOURNAMENT_PREVIEW_CONTEXT = config.context;
export const TOURNAMENT_PREVIEW_BASE = withAppBasePath(`/${config.slug}`);
export const TOURNAMENT_PREVIEW_MANIFEST = `${TOURNAMENT_PREVIEW_BASE}/manifest.webmanifest`;
const manifestStates = new WeakMap();
const TABS = new Set(["mecze", "grupy", "drabinka", "statystyki", "druzyny", "organizator"]);
const PROFILES = new Set(["druzyna", "zawodnik", "mecz"]);

export function isTournamentPage(context) {
  return context === TOURNAMENT_PUBLIC_CONTEXT || context === TOURNAMENT_PREVIEW_CONTEXT;
}

export function tournamentBasePath(context) {
  return withAppBasePath("/" + (context === TOURNAMENT_PREVIEW_CONTEXT ? TOURNAMENT_PREVIEW_SLUG : TOURNAMENT_PUBLIC_SLUG));
}

export function normalizeTournamentPreviewRoute(route) {
  const value = String(route || "home").replace(/^\/+|\/+$/g, "");
  if (!value || value === "home") return "home";
  const segments = value.split("/");
  if (segments.some(segment => !/^[a-z0-9_-]+$/i.test(segment))) return "home";
  if (segments.length === 1 || (segments.length === 2 && TABS.has(segments[1])) ||
      (segments.length === 3 && PROFILES.has(segments[1]))) return segments.join("/");
  return "home";
}

export function tournamentPath(context, route = "home") {
  const base = tournamentBasePath(context);
  const section = normalizeTournamentPreviewRoute(route);
  return section === "home" ? base : `${base}/${section}`;
}

export function tournamentPreviewPath(route) {
  return tournamentPath(TOURNAMENT_PREVIEW_CONTEXT, route);
}

function isTournamentManifest(link, doc) {
  if (!link?.getAttribute("href")) return false;
  try {
    const path = new URL(link.getAttribute("href"), doc.baseURI).pathname;
    return [TOURNAMENT_PUBLIC_CONTEXT, TOURNAMENT_PREVIEW_CONTEXT]
      .some(context => path === `${tournamentBasePath(context)}/manifest.webmanifest`);
  }
  catch { return false; }
}

// Each tournament catalogue has an independent installed-app identity and scope.
// Preserve the main site's original manifest, including custom attributes.
export function syncTournamentManifest(context, doc = document) {
  let state = manifestStates.get(doc);
  if (!isTournamentPage(context)) {
    if (state) {
      if (state.created) state.link.remove();
      else if (state.previousHref == null) state.link.removeAttribute("href");
      else state.link.setAttribute("href", state.previousHref);
      manifestStates.delete(doc);
    } else {
      // A dedicated HTML entry already has its own href before React starts.
      // The initial home-state effect can run once before routing is restored.
      const link = doc.querySelector('link[rel="manifest"]');
      if (isTournamentManifest(link, doc)) link.setAttribute("href", withAppBasePath("/manifest.json"));
    }
    return;
  }
  if (!state) {
    let link = doc.querySelector('link[rel="manifest"]');
    const created = !link;
    if (!link) {
      link = doc.createElement("link"); link.rel = "manifest"; doc.head.appendChild(link);
    }
    state = { link, created, previousHref: isTournamentManifest(link, doc) ? withAppBasePath("/manifest.json") : link.getAttribute("href") };
    manifestStates.set(doc, state);
  }
  state.link.setAttribute("href", `${tournamentBasePath(context)}/manifest.webmanifest`);
}

export function syncTournamentPreviewManifest(enabled, doc = document) {
  syncTournamentManifest(enabled ? TOURNAMENT_PREVIEW_CONTEXT : null, doc);
}
