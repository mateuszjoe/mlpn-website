const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readConfig(url, key) {
  try {
    const origin = new URL(url);
    if (origin.protocol !== 'https:' || origin.username || origin.password ||
        origin.pathname !== '/' || origin.search || origin.hash) return null;
    if (!/^sb_publishable_[a-z\d_-]+$/i.test(key)) {
      // Older MLPN installations use a public anon JWT in place of a publishable key.
      const parts = key.split('.');
      if (parts.length !== 3) return null;
      const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
      if (payload.role !== 'anon') return null;
    }
    return { url: origin.origin, key };
  } catch { return null; }
}

function callbackCode(raw, expected) {
  const url = new URL(raw);
  if (`${url.protocol}//${url.host}${url.pathname}` !== expected || url.username || url.password) return null;
  const fragment = new URLSearchParams(url.hash.slice(1));
  if (url.searchParams.has('error') || fragment.has('error')) throw new Error('Dostawca nie potwierdził logowania. Spróbuj ponownie.');
  const code = url.searchParams.get('code');
  if (!code) throw new Error('Brak kodu powrotnego. Rozpocznij logowanie ponownie.');
  return code;
}

function profileFromUser(user) {
  const data = user.user_metadata || {};
  const name = [data.mlpn_preview_display_name, data.full_name, data.name]
    .find(value => typeof value === 'string' && value.trim());
  return {
    displayName: name?.trim() || 'Użytkownik MLPN',
    teamId: typeof data.mlpn_preview_team_id === 'string' && UUID.test(data.mlpn_preview_team_id) ? data.mlpn_preview_team_id : null,
  };
}

module.exports = { callbackCode, profileFromUser, readConfig };
