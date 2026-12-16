import fixtures from './halinowCup2026Fixtures';

const { slug, date, teams, groups, matches } = fixtures;

export const halinowCup2026 = {
  id: slug, slug, name: 'Halinów Cup 2026', date, location: 'Halinów', timezone: 'Europe/Warsaw',
  status: 'upcoming', isDemo: false, isManaged: true, rulesConfirmed: false, rules: {},
  schedulePartial: false, singleCourt: true, teams, groups, matches,
};

// Only the untouched November announcement can be filled from the draw.
// The first explicit admin save still has to match its database revision.
export function withHalinowDraw(record) {
  if (record.slug !== slug || record.id !== slug || record._revision !== 1 ||
      record.date !== date || record.status !== 'upcoming' || record.name !== 'Turniej halowy MLPN' ||
      record.description !== 'Gramy 20 grudnia w Halinowie. Uczestników, format, dokładne miejsce i godziny opublikujemy po potwierdzeniu.' ||
      record.teams.length || record.groups.length || record.matches.length) return record;
  return { ...record, name: halinowCup2026.name, description: '', isManaged: true,
    schedulePartial: false, singleCourt: true, teams, groups, matches };
}
