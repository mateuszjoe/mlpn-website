import fs from 'fs';
import path from 'path';
import { logoByTeam, getLocalTeamLogo, resolvePreferredTeamLogo, resolveTeamLogo } from './teamLogos';

const publicUrl = process.env.PUBLIC_URL || "";

describe("shared club crests", () => {
  test.each(Object.entries(logoByTeam))("has a bundled image for %s", (team, url) => {
    const relativePath = url.slice(publicUrl.length).replace(/^\//, "");
    expect(fs.existsSync(path.resolve(__dirname, "../../public", relativePath))).toBe(true);
  });

  test.each([
    [" FC FAWORYT ", "FC Faworyt"],
    ["Fc KSS", "FC KSS"],
    ["sc halinow", "SC Halinów"],
    ["Al Mar Wolomin", "Al Mar Wołomin"],
  ])("matches normalized club name %s", (name, canonical) => {
    expect(getLocalTeamLogo(name)).toBe(logoByTeam[canonical]);
  });

  test.each([undefined, null, "", "  \t\n"])("uses the bundled crest when the database URL is %s", (url) => {
    expect(resolveTeamLogo("FC Faworyt", url)).toBe(`${publicUrl}/fc faworyt.png`);
  });

  test("preserves a supplied custom crest and trims surrounding whitespace", () => {
    expect(resolveTeamLogo("FC Faworyt", "  https://example.com/new-crest.webp  ")).toBe("https://example.com/new-crest.webp");
    expect(resolveTeamLogo("Unknown club", "/custom.png")).toBe("/custom.png");
  });

  test.each(["Unknown club", "", undefined, null])("does not invent a crest for %s", (team) => {
    expect(getLocalTeamLogo(team)).toBe("");
    expect(resolveTeamLogo(team, " ")).toBe("");
  });

  test("respects a subdirectory deployment PUBLIC_URL", () => {
    const originalPublicUrl = process.env.PUBLIC_URL;
    try {
      process.env.PUBLIC_URL = "/mlpn-preview";
      jest.isolateModules(() => {
        const isolated = require("./teamLogos");
        expect(isolated.getLocalTeamLogo("FC Faworyt")).toBe("/mlpn-preview/fc faworyt.png");
        expect(isolated.resolveTeamLogo("Fc KSS", null)).toBe("/mlpn-preview/fc kss.png");
        expect(isolated.resolveTeamLogo("FC Faworyt", "https://example.com/crest.png")).toBe("https://example.com/crest.png");
      });
    } finally {
      if (originalPublicUrl === undefined) delete process.env.PUBLIC_URL;
      else process.env.PUBLIC_URL = originalPublicUrl;
    }
  });
});

test('bundled crest mappings point to actual files, including Faworyt filename casing and spaces', () => {
  expect(getLocalTeamLogo('Fc Faworyt')).toBe(publicUrl + '/fc faworyt.png');
  expect(fs.readdirSync(path.resolve(__dirname, '../../public'))).toContain('fc faworyt.png');
});

test('uses the same normalized local fallback for league and game views', () => {
  expect(getLocalTeamLogo('  FC  FAWORYT ')).toBe(publicUrl + '/fc faworyt.png');
  expect(getLocalTeamLogo('Al Mar Wolomin')).toBe(publicUrl + '/almar wolomin.png');
  expect(getLocalTeamLogo('Sami Swoi FC')).toBe(publicUrl + '/team-logos/sami-swoi-fc.png');
  expect(getLocalTeamLogo('Unknown')).toBe('');
  expect(resolvePreferredTeamLogo('FC Faworyt', null)).toBe(publicUrl + '/fc faworyt.png');
  expect(resolvePreferredTeamLogo('FC Faworyt', 'https://example.supabase.co/storage/v1/object/public/old.png')).toBe(publicUrl + '/fc faworyt.png');
  expect(resolvePreferredTeamLogo('FC Faworyt', 'https://club.example/new.png')).toBe('https://club.example/new.png');
});
