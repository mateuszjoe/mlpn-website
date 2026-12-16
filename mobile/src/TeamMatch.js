import React, { useEffect, useState } from 'react';
import { AppState, Linking, StyleSheet, Text, View } from 'react-native';
import { Action, colors, ErrorText, Loading } from './controls';
import { loadTeamMatches } from './member';
import { detailsLink, latestResult } from './matches.cjs';
import { formatTimelineDate, getMatchTimeline, publicMatchTime } from '../../src/lib/matchTimeline';

export default function TeamMatch({ teamId }) {
  const [fixtures, setFixtures] = useState(null);
  const [error, setError] = useState('');
  const [openError, setOpenError] = useState('');
  const [retry, setRetry] = useState(0);
  const [clock, setClock] = useState(Date.now);
  const upcoming = getMatchTimeline(fixtures, { now: clock }).featured;
  const match = upcoming || latestResult(fixtures || []);
  const live = match?.status === 'live';

  useEffect(() => {
    let active = true;
    let timer;
    const controller = new AbortController();
    async function refresh() {
      try {
        const rows = await loadTeamMatches(teamId, controller.signal);
        if (!active) return;
        setFixtures(rows);
        setError('');
        setClock(Date.now());
      } catch {
        if (active) setError('Nie udało się odświeżyć terminarza.');
      } finally {
        if (active) timer = setTimeout(() => {
          if (AppState.currentState === 'active') refresh();
        }, live ? 60000 : 300000);
      }
    }
    refresh();
    const listener = !teamId && AppState.addEventListener('change', state => {
      if (state === 'active') setRetry(value => value + 1);
    });
    return () => {
      active = false;
      controller.abort();
      clearTimeout(timer);
      if (listener) listener.remove();
    };
  }, [teamId, retry, live]);

  async function openDetails() {
    setOpenError('');
    try { await Linking.openURL(detailsLink(match)); }
    catch { setOpenError('Nie udało się otworzyć szczegółów meczu.'); }
  }

  return <View style={styles.card}>
    <ErrorText>{error}</ErrorText>
    {error ? <Action secondary label="Spróbuj ponownie" onPress={() => setRetry(value => value + 1)} /> :
      !fixtures ? <Loading label="Pobieranie terminarza…" /> :
      !match ? <Text style={styles.sub}>Brak spotkań w tym sezonie.</Text> : <>
        <View style={styles.header}>
          <Text style={styles.label} accessibilityRole="header">{live ? 'Na żywo' : match.played ? 'Ostatni mecz' : 'Najbliższy mecz'}</Text>
          <Text style={styles.sub}>{[match.league, match.round && 'Kolejka ' + match.round].filter(Boolean).join(' · ')}</Text>
        </View>
        <Text style={styles.date}>{[match.date && formatTimelineDate(match.date, { short: true }), publicMatchTime(match)].filter(Boolean).join(' · ')}</Text>
        <View style={styles.row}>
          <Text style={styles.team}>{match.home}</Text>
          <Text style={styles.score}>{match.score || '–'}</Text>
          <Text style={styles.team}>{match.away}</Text>
        </View>
        {match.status.startsWith('walkover_') && <Text style={styles.sub}>Walkower</Text>}
        {match.venue ? <Text style={styles.sub}>{match.venue}</Text> : null}
        <Action label="Szczegóły meczu" onPress={openDetails} />
        <ErrorText>{openError}</ErrorText>
      </>}
  </View>;
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.paper, padding: 18, borderRadius: 16, borderColor: colors.line, borderWidth: 1, gap: 12 },
  header: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 6 },
  label: { color: colors.teal, fontSize: 17, fontWeight: '800' },
  date: { fontSize: 16, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 },
  sub: { fontSize: 14, color: colors.muted, textAlign: 'center' },
  team: { color: colors.ink, textAlign: 'center', flex: 1, fontSize: 16, fontWeight: '700' },
  score: { fontSize: 22, fontWeight: '800', color: colors.teal, textAlign: 'center' },
});
