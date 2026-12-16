import tournamentArchives from './tournamentArchives.json';
import tournamentHistorical from './tournamentHistorical.json';
import { applyTournamentCorrections } from './tournamentCorrections';
import { halinowCup2026 } from './halinowCup2026';

export const tournamentCatalog = [
  halinowCup2026,
  ...tournamentArchives.map(applyTournamentCorrections),
  ...tournamentHistorical,
];
