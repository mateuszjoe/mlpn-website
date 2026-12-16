import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Action, colors, ErrorText, Loading } from './controls';
import { loadTyper, saveTyperPick } from './typer';

const choices = ['1', 'X', '2'];
const kickoffFormat = new Intl.DateTimeFormat('pl-PL', {
  timeZone: 'Europe/Warsaw', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
});

function MatchCard({ match, now, blocked, onSave, saving }) {
  const [draft, setDraft] = useState(null);
  const kickoff = Date.parse(match.kickoffAt);
  const open = match.open && Number.isFinite(kickoff) && now < kickoff;
  const labels = { '1': match.home, X: 'Remis', '2': match.away };
  const selection = open ? draft ?? match.choice : match.choice;
  const changed = Boolean(draft && draft !== match.choice);
  return (
    <View style={styles.match}>
      <Text style={styles.date}>{Number.isFinite(kickoff) ? kickoffFormat.format(kickoff) : 'Termin nieznany'}</Text>
      <View style={styles.teams}>
        <Text style={styles.team}>{match.home}</Text>
        <Text style={styles.team}>{match.away}</Text>
      </View>
      {open && <View style={styles.choices}>
        {choices.map(choice => {
          const selected = selection === choice;
          return <Pressable key={choice} accessibilityRole="radio" accessibilityLabel={labels[choice]}
            accessibilityState={{ checked: selected, disabled: blocked }} disabled={blocked}
            style={({ pressed }) => [styles.choice, selected && styles.selected, pressed && styles.pressed]}
            onPress={() => setDraft(choice)}>
            <Text style={[styles.choiceName, selected && styles.selectedText]}>{choice}</Text>
            <Text style={[styles.choiceHelp, selected && styles.selectedText]}>
              {choice === '1' ? 'Gospodarze' : choice === '2' ? 'Goście' : 'Remis'}
            </Text>
          </Pressable>;
        })}
      </View>}
      {match.choice && <Text accessibilityLiveRegion="polite" style={styles.saved}>Zapisany typ: {labels[match.choice]}</Text>}
      {!open && <Text style={styles.note}>{match.choice ? 'Typowanie zamknięte.' : 'Typowanie zamknięte. Brak zapisanego typu.'}</Text>}
      {open && changed && <Action label={saving ? 'Zapisywanie…' : 'Zapisz typ'} busy={saving} disabled={blocked}
        onPress={async () => { if (await onSave(match.id, draft)) setDraft(null); }} />}
    </View>
  );
}

export default function TyperPanel({ accessToken, refreshIndex }) {
  const [matches, setMatches] = useState(null);
  const [reading, setReading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(null);
  const [now, setNow] = useState(Date.now);
  const version = useRef(0);
  const writeInFlight = useRef(false);
  const token = useRef(accessToken);
  token.current = accessToken;

  const refresh = useCallback(async () => {
    if (writeInFlight.current) return;
    const request = ++version.current;
    setReading(true);
    setError('');
    try {
      const { matches: rows } = await loadTyper(token.current);
      if (request === version.current) setMatches(rows);
    } catch (failure) {
      if (request === version.current) {
        setMatches(null);
        setError(failure.message || 'Nie udało się odczytać kolejki.');
      }
    } finally {
      if (request === version.current) {
        setReading(false);
        setNow(Date.now());
      }
    }
  }, []);

  useEffect(() => { refresh(); }, [refreshIndex, refresh]);
  useEffect(() => () => { version.current += 1; }, []);

  // Update availability at kickoff, also when a match card remains on screen.
  useEffect(() => {
    const next = Math.min(...(matches || []).filter(match => match.open)
      .map(match => Date.parse(match.kickoffAt)).filter(kickoff => kickoff > now));
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(1, Math.min(next - Date.now(), 2147483647)));
    return () => clearTimeout(timer);
  }, [matches, now]);

  async function save(id, pick) {
    if (writeInFlight.current || reading) return false;
    writeInFlight.current = true;
    const request = ++version.current;
    setSaving(id);
    setError('');
    try {
      const saved = await saveTyperPick(token.current, id, pick);
      if (request !== version.current) return false;
      setMatches(rows => rows.map(row => row.id === id ? saved : row));
      return true;
    } catch (failure) {
      if (request === version.current) {
        setError(failure.message || 'Nie udało się zapisać typu. Spróbuj ponownie.');
        if (failure.status === 401) setMatches(null);
        if (failure.status === 409) setMatches(rows => rows.map(row => row.id === id ? { ...row, open: false } : row));
      }
      return false;
    } finally {
      writeInFlight.current = false;
      if (request === version.current) { setSaving(null); setNow(Date.now()); }
    }
  }

  return <View style={styles.section}>
    <Text accessibilityRole="header" style={styles.title}>Typer</Text>
    <Text style={styles.note}>Kolejka testowa · godziny w Polsce</Text>
    {reading && <Loading label="Pobieranie kolejki…" />}
    <ErrorText>{error}</ErrorText>
    {Boolean(error) && !reading && <Action label="Odśwież kolejkę" secondary onPress={refresh} />}
    {matches?.length === 0 && <Text style={styles.empty}>Obecnie nie ma meczów w kolejce testowej.</Text>}
    {matches?.map(match => <MatchCard key={match.id} match={match} now={now}
      blocked={Boolean(saving) || reading} saving={saving === match.id} onSave={save} />)}
  </View>;
}

const styles = StyleSheet.create({
  section: { gap: 9 }, title: { fontSize: 28, fontWeight: '800', color: colors.ink, letterSpacing: -0.8 },
  note: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  match: { backgroundColor: colors.paper, borderColor: colors.line, borderWidth: 1, borderRadius: 16,
    padding: 18, gap: 13, marginTop: 4 },
  date: { fontSize: 14, fontWeight: '600', color: colors.teal },
  teams: { borderLeftWidth: 3, borderLeftColor: colors.gold, paddingLeft: 12, gap: 4 },
  team: { color: colors.ink, fontSize: 20, fontWeight: '700', letterSpacing: -0.4 },
  choices: { flexDirection: 'row', gap: 6 },
  choice: { flex: 1, paddingHorizontal: 2, paddingVertical: 8, minHeight: 48, borderRadius: 9,
    borderWidth: 1, borderColor: colors.line, backgroundColor: colors.base, alignItems: 'center', justifyContent: 'center' },
  choiceName: { color: colors.ink, fontWeight: '800', fontSize: 18 }, choiceHelp: { fontSize: 12, color: colors.muted, textAlign: 'center' },
  selected: { backgroundColor: colors.teal, borderColor: colors.teal }, selectedText: { color: colors.paper },
  pressed: { opacity: 0.75 }, saved: { color: colors.teal, fontSize: 15, fontWeight: '700' },
  empty: { backgroundColor: colors.paper, borderRadius: 10, padding: 15, color: colors.muted },
});
