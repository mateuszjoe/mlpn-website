// The web preview and the native app use the same test fixtures and saved choices.
const choices = ['1', 'X', '2'];
const loopback = ['localhost', '127.0.0.1', '[::1]'];

function pilotOrigin(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback.includes(url.hostname))) return null;
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function validMatch(match) {
  return match && typeof match.id === 'string' && typeof match.home === 'string' && typeof match.away === 'string'
    && typeof match.kickoffAt === 'string' && Number.isFinite(Date.parse(match.kickoffAt))
    && typeof match.open === 'boolean' && (match.choice === null || choices.includes(match.choice));
}

const requestErrors = {
  400: 'Wybierz zwycięstwo gospodarzy, remis albo zwycięstwo gości.',
  401: 'Zaloguj się ponownie, aby korzystać z Typera.',
  404: 'Tego spotkania nie ma w kolejce testowej.',
  409: 'Typowanie tego meczu zostało zamknięte.',
  503: 'Serwer nie mógł teraz potwierdzić konta MLPN. Spróbuj ponownie.',
};

export function createPilotTyperClient(apiUrl, fetcher = (...args) => fetch(...args)) {
  const origin = pilotOrigin(apiUrl);
  async function request(token, path, choice) {
    if (!origin) throw new Error('Skonfiguruj adres HTTPS serwera testowego Typera lub lokalny adres zwrotny.');
    if (!token) throw Object.assign(new Error(requestErrors[401]), { status: 401 });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetcher(origin + path, {
        method: choice ? 'PUT' : 'GET',
        headers: { Authorization: 'Bearer ' + token, ...(choice ? { 'Content-Type': 'application/json' } : {}) },
        ...(choice ? { body: JSON.stringify({ choice }) } : {}),
        credentials: 'omit', redirect: 'error', signal: controller.signal,
      });
      if (!response.ok) {
        const message = requestErrors[response.status] || 'Serwer Typera nie obsłużył żądania. Spróbuj ponownie.';
        throw Object.assign(new Error(message), { status: response.status });
      }
      const payload = await response.json();
      const valid = choice ? validMatch(payload) && payload.choice === choice && path === '/typer/picks/' + encodeURIComponent(payload.id)
        : Array.isArray(payload?.matches) && payload.matches.every(validMatch);
      if (!valid) throw new Error('Niepoprawna odpowiedź serwera Typera.');
      return payload;
    } catch (error) {
      if (error.status || error.message === 'Niepoprawna odpowiedź serwera Typera.') throw error;
      throw new Error('Nie udało się połączyć z testowym serwerem Typera. Sprawdź połączenie i spróbuj ponownie.');
    } finally {
      clearTimeout(timer);
    }
  }
  return {
    loadTyper: token => request(token, '/typer'),
    saveTyperPick: async (token, matchId, choice) => {
      if (!choices.includes(choice)) throw Object.assign(new Error(requestErrors[400]), { status: 400 });
      return request(token, '/typer/picks/' + encodeURIComponent(matchId), choice);
    },
  };
}
