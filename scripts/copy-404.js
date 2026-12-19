const fs = require("fs");
const path = require("path");
const { createBookPreviewHtml, config } = require("./lib/bookPreviewHtml.cjs");
const { createTournamentHtml, createTournamentManifest, getTournamentRoutes, config: tournamentPreviewConfig } = require("./lib/tournamentPreviewHtml.cjs");
const catalogPaths = require("../src/lib/catalogPaths.json");

const buildDir = path.resolve(__dirname, "..", "build");
const indexPath = path.join(buildDir, "index.html");
const notFoundPath = path.join(buildDir, "404.html");
const { buildCrestThumbnails } = require('./lib/crestThumbnails.cjs');
const { sections, pageHtml, tournamentPage, loadPublicPages } = require('./lib/publicEntries.cjs');

if (!fs.existsSync(indexPath)) {
  throw new Error("Cannot create GitHub Pages SPA fallback: build/index.html is missing.");
}

fs.copyFileSync(indexPath, notFoundPath);
buildCrestThumbnails(buildDir);
console.log("Created build/404.html for GitHub Pages client-side routes.");

const html = fs.readFileSync(indexPath, "utf8");
const basePath = new URL(process.env.PUBLIC_URL || "/", "https://mlpn.pl").pathname.replace(/\/+$/, "");
const reviewOnly = process.env.REACT_APP_REVIEW_PREVIEW === "true";
function writeEntry(route, source) {
  const directory = path.join(buildDir, route);
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "index.html"), source);
}

// Both OAuth redirects must open the SPA directly, including on static hosts
// that redirect directory requests to the same URL with a trailing slash.
const callbackHtml = html.replace(/<head>/i, '<head><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer">');
writeEntry("auth/callback", callbackHtml);
if (!reviewOnly) writeEntry("auth/staff-callback", callbackHtml);
if (!reviewOnly) writeEntry("admin/turnieje", callbackHtml);
if (reviewOnly) {
  for (const route of ["gry", "gry/typer", "gry/fantasy", "gry/quiz"]) writeEntry(route, html);
} else {
  for (const [route, metadata] of Object.entries(sections)) writeEntry(route, pageHtml(html, route, metadata));
}

// Keep old shared links unlisted even before the SPA loads.
writeEntry(config.slug, createBookPreviewHtml(html));

const cup = require("../src/data/halinowCup2026Fixtures");
const archivePath = path.resolve(__dirname, "..", "src", "data", "tournamentArchives.json");
const archives = fs.existsSync(archivePath) ? JSON.parse(fs.readFileSync(archivePath, "utf8")) : [];
if (!Array.isArray(archives)) throw new Error("Tournament archives must be an array.");
const corrections = require('../src/data/tournamentCorrections.json');
for (const correction of corrections) {
  const archive = archives.find(item => item.slug === correction.tournamentSlug);
  if (archive) archive.unassignedPlayers = [...(archive.unassignedPlayers || []), ...(correction.players || [])];
}
const historical = require("../src/data/tournamentHistorical.json");
if (!Array.isArray(historical)) throw new Error("Historical tournaments must be an array.");
const tournaments = [cup, ...archives, ...historical];
for (const preview of (reviewOnly ? [true] : [false, true])) {
  const options = { preview, basePath };
  const root = preview ? tournamentPreviewConfig.slug : catalogPaths.tournaments;
  const routes = getTournamentRoutes(tournaments, options);
  const source = createTournamentHtml(html, options);
  for (const route of routes) {
    writeEntry(route, preview ? source : pageHtml(source, route, tournamentPage(route, tournaments)));
  }
  fs.copyFileSync(
    path.resolve(__dirname, "..", "public", "turnieje", "tournament-notifications-sw.js"),
    path.join(buildDir, root, "tournament-notifications-sw.js")
  );
  fs.writeFileSync(path.join(buildDir, root, "manifest.webmanifest"), JSON.stringify(createTournamentManifest(options), null, 2));
  console.log(`Created ${routes.length} ${preview ? "unlisted" : "public"} tournament entry points and a scoped notification worker.`);
}

// Only a real release has a public database. The compile-only job uses example.invalid.
const url = process.env.REACT_APP_SUPABASE_URL;
if (!reviewOnly && url && !/^https:\/\/example\.(?:invalid|supabase\.co)\/?$/.test(url)) {
  loadPublicPages(url, process.env.REACT_APP_SUPABASE_ANON_KEY).then(pages => {
    for (const [route, metadata] of pages) writeEntry(route, pageHtml(html, route, metadata));
    console.log(`Created ${pages.size} public profile and match entry points.`);
  }).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
