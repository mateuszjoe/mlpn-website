import React, { useEffect, useRef, useState } from 'react';
import {
  AppState, Image, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StatusBar, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import Constants from 'expo-constants';
import { Action, colors, ErrorText, Loading } from './src/controls';
import { loadMemberProfile, memberClient, signInWithPassword, signInWithProvider, signOutMember, useMemberSession } from './src/member';
import TyperPanel from './src/TyperPanel';
import TeamMatch from './src/TeamMatch';
import { resolvePreferredTeamLogo } from '../src/lib/teamLogos';

const emblem = require('./assets/mlpn-on-dark.png');

function Header({ onSignOut, busy }) {
  return <SafeAreaView edges={['top', 'left', 'right']} style={styles.header}>
    <View style={styles.headerRow}>
      <View style={styles.brand}>
        <Image source={emblem} resizeMode="contain" style={styles.logo} accessible={false} />
        <View><Text style={styles.wordmark}>MLPN</Text><Text style={styles.city}>SULEJÓWEK</Text></View>
      </View>
      {onSignOut && <Pressable accessibilityRole="button" disabled={busy} accessibilityState={{ disabled: busy, busy }}
        onPress={onSignOut} style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}>
        <Text style={styles.headerButtonText}>{busy ? 'Wylogowywanie…' : 'Wyloguj się'}</Text>
      </Pressable>}
    </View>
    <View style={styles.goldRule} />
  </SafeAreaView>;
}

function MemberLinks() {
  const [error, setError] = useState('');
  async function visit(path) {
    setError('');
    try { await Linking.openURL('https://mlpn.pl/info/' + path); }
    catch { setError('Nie udało się otworzyć strony MLPN.'); }
  }
  return <View style={styles.links}>
    <Pressable accessibilityRole="link" style={styles.textButton} onPress={() => visit('polityka-prywatnosci')}>
      <Text style={styles.link}>Prywatność</Text>
    </Pressable>
    <Pressable accessibilityRole="link" style={styles.textButton} onPress={() => visit('usuwanie-danych')}>
      <Text style={styles.link}>Usuwanie konta</Text>
    </Pressable>
    <ErrorText>{error}</ErrorText>
  </View>;
}

function Login({ sessionError }) {
  const [emailMode, setEmailMode] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const pending = useRef(false);
  const passwordInput = useRef(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  async function login(method) {
    if (pending.current) return;
    pending.current = true;
    setBusy(method);
    setError('');
    try {
      if (method === 'email') await signInWithPassword(email.trim(), password);
      else await signInWithProvider(method);
    } catch (failure) {
      if (mounted.current) setError(failure.message || 'Nie udało się zalogować. Spróbuj ponownie.');
    } finally {
      pending.current = false;
      if (mounted.current) setBusy('');
    }
  }

  return <View style={styles.loginCard}>
    <Text accessibilityRole="header" style={styles.title}>Zaloguj się do MLPN</Text>
    <Text style={styles.body}>Wybierz sposób logowania, którego używasz na stronie ligi.</Text>
    <ErrorText>{sessionError || error}</ErrorText>
    {!memberClient && !sessionError && <ErrorText>W tej kompilacji brakuje konfiguracji konta MLPN.</ErrorText>}
    <Action label="Zaloguj się przez Google" onPress={() => login('google')} disabled={Boolean(busy) || !memberClient} busy={busy === 'google'} />
    <Action label="Zaloguj się przez Facebooka" secondary onPress={() => login('facebook')} disabled={Boolean(busy) || !memberClient} busy={busy === 'facebook'} />
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: emailMode, disabled: Boolean(busy) }}
      disabled={Boolean(busy)} style={styles.textButton} onPress={() => { setEmailMode(!emailMode); setError(''); }}>
      <Text style={styles.link}>{emailMode ? 'Ukryj logowanie hasłem' : 'Użyj adresu e-mail i hasła'}</Text>
    </Pressable>
    {emailMode && <>
      <Text style={styles.inputLabel}>Adres e-mail</Text>
      <TextInput value={email} onChangeText={setEmail} accessibilityLabel="Adres e-mail" autoCapitalize="none"
        autoComplete="email" autoCorrect={false} keyboardType="email-address" returnKeyType="next"
        onSubmitEditing={() => passwordInput.current?.focus()} style={styles.input} editable={!busy} />
      <Text style={styles.inputLabel}>Hasło</Text>
      <TextInput ref={passwordInput} value={password} onChangeText={setPassword} accessibilityLabel="Hasło"
        secureTextEntry autoCapitalize="none" autoComplete="current-password" autoCorrect={false}
        returnKeyType="go" style={styles.input} editable={!busy}
        onSubmitEditing={() => { if (memberClient && email.trim() && password) login('email'); }} />
      <Action label="Zaloguj się" busy={busy === 'email'} disabled={Boolean(busy) || !email.trim() || !password || !memberClient}
        onPress={() => login('email')} />
    </>}
  </View>;
}

function TeamCrest({ team }) {
  const [failedUrl, setFailedUrl] = useState('');
  const source = resolvePreferredTeamLogo(team.name, team.logo_url);
  const uri = source.startsWith('/') && !source.startsWith('//') ? encodeURI('https://mlpn.pl' + source) : source;
  const showImage = uri && /^https:\/\//i.test(uri) && failedUrl !== uri;
  return <View style={styles.crest}>
    {showImage ? <Image source={{ uri }} resizeMode="contain" style={styles.crestImage}
      accessible={false} onError={() => setFailedUrl(uri)} /> :
      <Text style={styles.monogram}>{team.abbreviation || team.name.split(/\s+/).slice(0, 3).map(word => word[0]).join('').toUpperCase()}</Text>}
  </View>;
}

function FavoriteTeam({ userId, refreshIndex }) {
  const [profile, setProfile] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setError('');
    setProfile(null);
    loadMemberProfile(userId).then(result => { if (active) setProfile(result); })
      .catch(failure => { if (active) setError(failure.message || 'Nie udało się pobrać profilu.'); });
    return () => { active = false; };
  }, [userId, refreshIndex]);

  return <><View style={styles.profile}>
    <Text accessibilityRole="header" style={styles.teamLabel}>Moja drużyna</Text>
    {profile?.team && <View style={styles.teamRow}>
      <TeamCrest team={profile.team} />
      <Text style={styles.teamName}>{profile.team.name}</Text>
    </View>}
    {profile && !profile.team && <Text style={styles.profileMessage}>
      {profile.teamId ? 'Wybranej drużyny nie ma obecnie w katalogu MLPN.' : 'Wybierz ulubioną drużynę w ustawieniach konta na stronie MLPN, a następnie odśwież ten ekran.'}
    </Text>}
    {!profile && <Text accessibilityRole={error ? 'alert' : undefined} style={styles.profileMessage}>
      {error || 'Pobieranie profilu…'}
    </Text>}
    {profile?.displayName ? <Text style={styles.memberName}>{profile.displayName}</Text> : null}
  </View>
  {profile && <TeamMatch key={profile.team?.id ?? 'league'} teamId={profile.team?.id} />}
  </>;
}

function MemberHome({ session }) {
  const [refreshIndex, setRefreshIndex] = useState(0);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState('');
  const logoutPending = useRef(false);
  const refresh = () => setRefreshIndex(current => current + 1);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') refresh(); });
    return () => subscription.remove();
  }, []);

  async function logout() {
    if (logoutPending.current) return;
    logoutPending.current = true;
    setSigningOut(true);
    setError('');
    try { await signOutMember(); }
    catch (failure) { setError(failure.message || 'Nie udało się wylogować.'); }
    finally { logoutPending.current = false; setSigningOut(false); }
  }

  return <>
    <Header onSignOut={logout} busy={signingOut} />
    <SafeAreaView edges={['left', 'right', 'bottom']} style={styles.flex}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.topline}>
          <Text accessibilityRole="header" style={styles.title}>Twoje konto</Text>
          <Pressable accessibilityRole="button" onPress={refresh} style={styles.textButton}>
            <Text style={styles.link}>Odśwież</Text>
          </Pressable>
        </View>
        <ErrorText>{error}</ErrorText>
        <FavoriteTeam userId={session.user.id} refreshIndex={refreshIndex} />
        {Constants.expoConfig?.extra?.enablePilot ?
          <TyperPanel accessToken={session.access_token} refreshIndex={refreshIndex} /> : null}
        <MemberLinks />
      </ScrollView>
    </SafeAreaView>
  </>;
}

function MobileSession() {
  const { session, loading, error } = useMemberSession();
  const [guest, setGuest] = useState(false);
  if (session?.user?.id) return <MemberHome key={session.user.id} session={session} />;
  return <>
    <Header />
    <SafeAreaView edges={['left', 'right', 'bottom']} style={styles.flex}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
          {loading ? <Loading label="Odtwarzanie sesji…" /> : <>
            {guest ? <TeamMatch /> : <Login sessionError={error} />}
            {memberClient && <Action secondary label={guest ? 'Zaloguj się' : 'Zobacz mecz bez logowania'}
              onPress={() => setGuest(value => !value)} />}
            <MemberLinks />
          </>}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  </>;
}

export default function App() {
  return <SafeAreaProvider style={styles.shell}>
    <StatusBar barStyle="light-content" />
    <MobileSession />
  </SafeAreaProvider>;
}

const styles = StyleSheet.create({
  shell: { flex: 1, backgroundColor: colors.base }, flex: { flex: 1 },
  header: { backgroundColor: colors.navy }, headerRow: { width: '100%', maxWidth: 650, alignSelf: 'center',
    paddingHorizontal: 20, minHeight: 76, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 10 }, logo: { width: 43, height: 48 },
  wordmark: { fontWeight: '900', fontSize: 24, color: colors.paper, letterSpacing: 0.6 },
  city: { fontSize: 10, fontWeight: '700', letterSpacing: 1.5, color: '#CADBDD' },
  goldRule: { height: 2, width: '32%', backgroundColor: colors.gold },
  headerButton: { minHeight: 46, justifyContent: 'center', paddingHorizontal: 4, flexShrink: 1 },
  headerButtonText: { color: colors.paper, fontSize: 14, fontWeight: '600' }, pressed: { opacity: 0.75 },
  content: { alignSelf: 'center', width: '100%', maxWidth: 650, padding: 18, paddingBottom: 36, gap: 16 },
  loginCard: { marginTop: 16, padding: 22, borderRadius: 16, backgroundColor: colors.paper, borderColor: colors.line,
    borderWidth: 1, gap: 12 },
  title: { color: colors.ink, fontSize: 27, fontWeight: '800', letterSpacing: -0.8, flexShrink: 1 },
  body: { color: colors.muted, fontSize: 16, lineHeight: 23, marginBottom: 5 },
  textButton: { minHeight: 44, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 5 },
  link: { fontSize: 15, fontWeight: '700', color: colors.teal },
  links: { flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', gap: 14 },
  inputLabel: { color: colors.ink, fontSize: 15, fontWeight: '600' },
  input: { backgroundColor: colors.base, color: colors.ink, minHeight: 47, paddingHorizontal: 12,
    borderRadius: 8, borderWidth: 1, borderColor: colors.line, fontSize: 16 },
  topline: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  profile: { backgroundColor: colors.deep, padding: 20, borderRadius: 16, gap: 12 },
  teamLabel: { color: colors.gold, fontSize: 16, fontWeight: '700' },
  teamRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  teamName: { flex: 1, fontSize: 26, fontWeight: '800', letterSpacing: -0.7, color: colors.paper },
  crest: { width: 58, height: 58, borderRadius: 12, backgroundColor: colors.paper, justifyContent: 'center', alignItems: 'center' },
  crestImage: { width: 48, height: 48 }, monogram: { color: colors.teal, fontWeight: '800', fontSize: 16, textAlign: 'center' },
  profileMessage: { color: colors.paper, fontSize: 16, lineHeight: 23 },
  memberName: { color: '#CBDFDE', fontSize: 14, fontWeight: '500' },
});
