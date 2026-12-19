// Season grants stay the single source of truth. Never turn a staff member into an administrator.
const grants = {
  enter: 'results.enter', edit: 'results.edit', roster: 'rosters.edit',
  teamCreate: 'teams.create', teamEdit: 'teams.edit', teamDelete: 'teams.delete',
  playerCreate: 'players.create', playerEdit: 'players.edit', playerDelete: 'players.delete',
  schedule: 'schedule.edit', settings: 'seasons.edit',
};

export const TOURNAMENT_PERMISSIONS = Object.values(grants);

export function tournamentAccess({ user, isAdmin, isAccountActive, can }) {
  const active = Boolean(user && isAccountActive === true);
  const admin = active && isAdmin === true;
  return { admin, ...Object.fromEntries(Object.entries(grants).map(([field, key]) =>
    [field, admin || (active && can?.(key) === true)])) };
}

export function canManageTournament(item, access) {
  return Boolean(access?.admin || (
    access && Object.values(access).some(Boolean) && item?.isManaged === true &&
    !item.isImported && !item.isPartialArchive && !item.isDemo && !item.isTest && !item.isLocalCopy &&
    ['upcoming', 'live', 'completed'].includes(item.status) && item._revision > 0
  ));
}
