import { hasGrantedPermissions } from './adminPermissions';

export function getAccountGroup(user) {
  const grants = user?.permissions;
  return ['admin', 'editor'].includes(user?.role) ||
    (grants && typeof grants === 'object' && !Array.isArray(grants) && Object.keys(grants).length > 0 && hasGrantedPermissions(grants))
    ? 'staff' : 'users';
}

export function getAccountRoleLabel(user) {
  if (user?.role === 'admin') return 'Administrator';
  if (user?.role === 'editor') return 'Redaktor';
  return getAccountGroup(user) === 'staff' ? 'Własne uprawnienia' : 'Użytkownik';
}

const normalizeSearch = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[łŁ]/g, 'l').toLocaleLowerCase('pl').replace(/\s+/g, ' ').trim();

// Build once after a successful read. Filtering a search should not parse permissions
// or rebuild the Polish search key for each account on every keystroke.
export function indexAccountDirectory(users = []) {
  const groups = { users: [], staff: [] };
  const byId = new Map();
  for (const user of users) {
    if (!user) continue;
    byId.set(user.id, user);
    groups[getAccountGroup(user)].push({
      user, searchable: normalizeSearch([user.display_name, user.first_name, user.last_name, user.email].filter(Boolean).join(' ')),
    });
  }
  return {
    counts: { users: groups.users.length, staff: groups.staff.length },
    byId,
    filter({ group = 'users', query = '', status = 'all' } = {}) {
      const terms = normalizeSearch(query).split(' ').filter(Boolean);
      return groups[group].filter(({ user, searchable }) =>
        (status === 'all' || (user.account_status || 'active') === status) &&
        terms.every(term => searchable.includes(term))
      ).map(entry => entry.user);
    },
  };
}

export const filterAccountDirectory = (users, options) => indexAccountDirectory(users).filter(options);
export const countAccountGroups = users => indexAccountDirectory(users).counts;

const BATCH_SIZE = 500;
const COLUMNS = 'id,role,permissions,account_status,display_name,first_name,last_name,email';

// Keep the full set private until every page is accounted for. The API can
// return fewer rows than requested, so use the actual length as the next offset.
export async function fetchAccountDirectory(client, signal) {
  const rows = [];
  const ids = new Set();
  let total;
  do {
    const start = rows.length;
    const { data, error, count } = await client.from('profiles')
      .select(COLUMNS, { count: 'exact' })
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(start, start + BATCH_SIZE - 1)
      .abortSignal(signal);
    if (signal.aborted) return null;
    if (error) throw error;
    if (!Number.isSafeInteger(count) || count < 0 || !Array.isArray(data) ||
        (total !== undefined && count !== total) || start + data.length > count ||
        (!data.length && start < count)) throw new Error('Niepełna lista kont.');
    total = count;
    for (const user of data) {
      if (!user?.id || ids.has(user.id)) throw new Error('Lista kont zmieniła się podczas pobierania.');
      ids.add(user.id);
      rows.push(user);
    }
  } while (rows.length < total);
  return rows;
}
