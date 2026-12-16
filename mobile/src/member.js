import 'react-native-url-polyfill/auto';
import { useEffect, useState } from 'react';
import { AppState, Linking, Platform } from 'react-native';
import { createClient, processLock } from '@supabase/supabase-js';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import Constants from 'expo-constants';
import { callbackCode, profileFromUser, readConfig } from './memberProtocol.cjs';
import { createSessionStorage } from './sessionStorage.cjs';
import { publicFixtures } from './matches.cjs';

const isWeb = Platform.OS === 'web';
const localWeb = isWeb && ['localhost', '127.0.0.1', '[::1]'].includes(globalThis.location?.hostname);
const redirectTo = localWeb ? `${globalThis.location.origin}/auth/callback` : Constants.expoConfig?.extra?.oauthCallback;
if (localWeb) WebBrowser.maybeCompleteAuthSession();

// Supabase generates its PKCE challenge using WebCrypto. Hermes needs the
// native cryptography implementation on devices that lack these web APIs.
if (!isWeb) {
  const crypto = globalThis.crypto ?? (globalThis.crypto = {});
  if (!crypto.getRandomValues) crypto.getRandomValues = Crypto.getRandomValues;
  if (!crypto.subtle) crypto.subtle = { digest: Crypto.digest };
}

const config = (!isWeb || localWeb) && readConfig(
  process.env.EXPO_PUBLIC_SUPABASE_URL,
  process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
);
const storage = isWeb ? {
  getItem: key => globalThis.sessionStorage.getItem(key),
  setItem: (key, value) => globalThis.sessionStorage.setItem(key, value),
  removeItem: key => globalThis.sessionStorage.removeItem(key),
} : createSessionStorage(SecureStore, Crypto.randomUUID);

export const memberClient = config ? createClient(config.url, config.key, {
  auth: {
    storage,
    storageKey: `mlpn-mobile.${new URL(config.url).hostname}`,
    flowType: 'pkce',
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
    lock: processLock,
  },
}) : null;

// League data is public. Do not send the signed-in member's session for reads.
const league = config ? createClient(config.url, config.key, {
  auth: { storageKey: 'mlpn-mobile-public', detectSessionInUrl: false, persistSession: false, autoRefreshToken: false },
}) : null;

export async function loadTeamMatches(teamId, signal) {
  const { data: season, error } = await league.from('seasons').select('id,year,status,is_current')
    .order('is_current', { ascending: false }).order('year', { ascending: false })
    .limit(1).abortSignal(signal).maybeSingle();
  if (error) throw error;
  if (!season) return [];
  const query = () => league.from('v_matches')
    .select('id,home_team_id,away_team_id,home_team_name,away_team_name,match_date,match_time,status,round,league_code,venue,home_goals,away_goals,notes')
    .eq('season_id', season.id);
  if (teamId) {
    const fixtures = await query().or('home_team_id.eq.' + teamId + ',away_team_id.eq.' + teamId).abortSignal(signal);
    if (fixtures.error) throw fixtures.error;
    return publicFixtures(fixtures.data, teamId, season);
  }
  // Guest mode only needs open fixtures and a small set of recent results.
  const [open, last] = await Promise.all([
    season.status === 'completed' ? {data: []} : query().in('status', ['live','scheduled']).abortSignal(signal),
    query().in('status', ['completed','walkover_home','walkover_away'])
      .order('match_date', { ascending: false, nullsFirst: false })
      .order('match_time', { ascending: false, nullsFirst: false }).limit(10).abortSignal(signal),
  ]);
  if (open.error || last.error) throw open.error || last.error;
  return publicFixtures([...open.data, ...last.data], null, season);
}

function requireClient() {
  if (!memberClient) throw new Error('Brakuje konfiguracji połączenia z kontem MLPN.');
  return memberClient;
}

let lastExchange;
function finishOAuth(url) {
  const code = callbackCode(url, redirectTo);
  if (!code) throw new Error('Nieprawidłowy adres powrotu do MLPN.');
  if (lastExchange?.code === code) return lastExchange.promise;
  const promise = requireClient().auth.exchangeCodeForSession(code).then(({ data, error }) => {
    if (error || !data.session) throw new Error('Logowanie wygasło. Wybierz ponownie tę samą metodę logowania.');
  });
  lastExchange = { code, promise };
  return promise;
}

export function useMemberSession() {
  const [state, setState] = useState({ session: null, loading: Boolean(memberClient), error: '' });
  useEffect(() => {
    if (!memberClient) return undefined;
    let active = true;
    const { data: { subscription } } = memberClient.auth.onAuthStateChange((_event, session) => {
      if (active) setState({ session: session ?? null, loading: false, error: '' });
    });
    const setError = error => {
      if (active) setState(old => ({ ...old, loading: false, error: error.message }));
    };
    // A cold start can follow an OS-initiated termination during the provider flow.
    // A running app instead receives the callback from openAuthSessionAsync.
    if (!isWeb) Linking.getInitialURL().then(url => {
      if (active && url && callbackCode(url, redirectTo) !== null) return finishOAuth(url);
    }).catch(setError);
    function updateRefresh(status) {
      if (status === 'active') memberClient.auth.startAutoRefresh();
      else if (status === 'background' || status === 'inactive') memberClient.auth.stopAutoRefresh();
    }
    if (!isWeb) updateRefresh(AppState.currentState);
    const appEvents = !isWeb && AppState.addEventListener('change', updateRefresh);
    return () => {
      active = false;
      subscription.unsubscribe();
      if (appEvents) appEvents.remove();
      if (!isWeb) memberClient.auth.stopAutoRefresh();
    };
  }, []);
  return state;
}

let oauthInProgress = false;
export async function signInWithProvider(provider) {
  const client = requireClient();
  if (!redirectTo) throw new Error('Brak adresu powrotu do MLPN.');
  if (!['google', 'facebook'].includes(provider)) throw new Error('Nieznana metoda logowania.');
  if (oauthInProgress) return;
  oauthInProgress = true;
  try {
    const { data, error } = await client.auth.signInWithOAuth({
      provider,
      options: {
        redirectTo, skipBrowserRedirect: true,
        ...(provider === 'google' ? { queryParams: { prompt: 'select_account' } } : { scopes: 'email' }),
      },
    });
    if (error || !data?.url) throw new Error('Nie udało się rozpocząć logowania.');
    const url = new URL(data.url);
    if (url.origin !== config.url || url.pathname !== '/auth/v1/authorize' ||
        url.searchParams.get('code_challenge_method')?.toLowerCase() !== 's256') {
      throw new Error('Nie udało się przygotować bezpiecznego logowania.');
    }
    const result = await WebBrowser.openAuthSessionAsync(url.href, redirectTo);
    if (result.type === 'cancel' || result.type === 'dismiss') return;
    if (result.type !== 'success') throw new Error('Nie udało się wrócić z logowania do MLPN.');
    await finishOAuth(result.url);
  } finally { oauthInProgress = false; }
}

export async function signInWithPassword(email, password) {
  const { error } = await requireClient().auth.signInWithPassword({ email: email.trim(), password });
  if (error?.code === 'invalid_credentials') throw new Error('Sprawdź adres e-mail i hasło do konta MLPN.');
  if (error) throw new Error('Nie udało się zalogować. Spróbuj ponownie.');
}

export async function signOutMember() {
  const { error } = await requireClient().auth.signOut({ scope: 'local' });
  if (error) throw new Error('Nie udało się wylogować. Spróbuj ponownie.');
}

export async function loadMemberProfile(userId) {
  const client = requireClient();
  const { data, error } = await client.auth.getUser();
  if (error || !data?.user || data.user.id !== userId) throw new Error('Nie udało się odczytać bieżącego profilu MLPN.');
  const profile = profileFromUser(data.user);
  let team = null;
  if (profile.teamId) {
    const result = await league.from('teams').select('id,name,abbreviation,logo_url')
      .eq('id', profile.teamId).maybeSingle();
    if (result.error) throw new Error('Nie udało się pobrać ulubionej drużyny. Odśwież profil.');
    team = result.data;
  }
  return { ...profile, team };
}
