// The form edits counters. Retain all matching events, including their IDs,
// order, minutes, penalty flags and notes. Only send actual differences.
const count = value => Math.max(0, Number.parseInt(value, 10) || 0);
const ownGoal = event => event.event_type === 'OWN_GOAL' || event.is_own_goal;

// A lower goals counter doesn't say which goal to remove. Prefer the actual
// recorded pair over moving its assist (and losing the minute or penalty flag).
function keepGoals(events, amount, available) {
  const kept = new Set();
  for (const goal of events) {
    if (kept.size === amount) break;
    const remaining = available.get(goal.assist_player_id);
    if (remaining > 0) {
      kept.add(goal);
      available.set(goal.assist_player_id, remaining - 1);
    }
  }
  for (const goal of events) {
    if (kept.size === amount) break;
    if (!goal.assist_player_id) kept.add(goal);
  }
  for (const goal of events) {
    if (kept.size === amount) break;
    kept.add(goal);
  }
  return events.filter(goal => kept.has(goal));
}

function allocateAssists(goals, assists) {
  // Seed the matching with the actual recorded assists. Only displace a pair
  // if an additional assist cannot otherwise be assigned to a different scorer.
  const owner = goals.map(() => null);
  const remaining = new Set(assists.map((_, i) => i));
  goals.forEach((goal, i) => {
    const previous = goal.assist_player_id;
    if (!previous || previous === goal.player_id) return;
    const index = assists.findIndex((player, j) => player === previous && remaining.has(j));
    if (index >= 0) {
      owner[i] = index;
      remaining.delete(index);
    }
  });

  function assign(index, visited) {
    for (const free of [true, false]) {
      for (let i = 0; i < goals.length; i++) {
        if ((owner[i] === null) !== free || visited.has(i) || assists[index] === goals[i].player_id) continue;
        visited.add(i);
        if (free || assign(owner[i], visited)) {
          owner[i] = index;
          return true;
        }
      }
    }
    return false;
  }

  for (const index of remaining) {
    if (!assign(index, new Set())) throw new Error('Nie można przypisać asysty do własnego gola.');
  }
  return goals.map((goal, i) => ({ ...goal, assist_player_id: owner[i] === null ? null : assists[owner[i]] }));
}

export function matchEventChanges(original, match, selection, stats, editedEvents, status) {
  if (status === 'live' || (status !== 'completed' && status === original.status)) return null;
  const previous = new Map(original.events.map(e => [e.id, e]));
  const next = [];
  if (status === 'completed') {
    for (const side of ['home', 'away']) {
      const team = match[side + '_team_id'];
      const byScorer = new Map(selection[side].map(id => [id, []]));
      for (const event of original.events) {
        if (event.team_id === team && event.event_type === 'GOAL' && !ownGoal(event)) {
          byScorer.get(event.player_id)?.push(event);
        }
      }
      const assists = [];
      const available = new Map(selection[side].map(id => [id, count(stats[id]?.assists)]));
      // Reserve assists on goals that cannot be removed before choosing which
      // of another scorer's goals to keep. Roster order must not decide this.
      const removals = id => Math.max(0, byScorer.get(id).length - count(stats[id]?.goals));
      for (const id of [...selection[side]].sort((a, b) => removals(a) - removals(b))) {
        const amount = count(stats[id]?.goals);
        const kept = keepGoals(byScorer.get(id), amount, available);
        while (kept.length < amount) kept.push({ team_id: team, player_id: id, event_type: 'GOAL' });
        byScorer.set(id, kept);
      }
      for (const id of selection[side]) {
        const player = stats[id] || {};
        for (const [field, type] of [['yellow', 'YELLOW_CARD'], ['red', 'RED_CARD']]) {
          const amount = count(player[field]);
          if (!amount) continue;
          const retained = original.events.filter(e =>
            e.team_id === team && e.player_id === id && e.event_type === type && !ownGoal(e));
          for (let i = 0; i < amount; i++) {
            next.push(retained[i] || { team_id: team, player_id: id, event_type: type });
          }
        }
        for (let i = 0; i < count(player.assists); i++) assists.push(id);
      }
      next.push(...allocateAssists([...byScorer.values()].flat(), assists));
    }
    next.push(...editedEvents.filter(ownGoal));
  }

  const add = [];
  const assists = [];
  for (const event of next) {
    const old = previous.get(event.id);
    if (!old) {
      add.push({
        team_id: event.team_id, player_id: event.player_id, event_type: event.event_type,
        is_own_goal: Boolean(ownGoal(event)), assist_player_id: event.assist_player_id || null,
      });
    } else {
      previous.delete(event.id);
      if ((old.assist_player_id || null) !== (event.assist_player_id || null)) {
        assists.push({ id: event.id, assist_player_id: event.assist_player_id || null });
      }
    }
  }
  if (!add.length && !assists.length && !previous.size) return null;
  return { add, assists, remove: [...previous.keys()] };
}

export function changedMatchFields(original, fields) {
  return Object.fromEntries(Object.entries(fields).filter(([key, value]) => value !== (original[key] ?? null)));
}

export function sameParticipants(a, b) {
  return ['home', 'away'].every(side =>
    a[side].length === b[side].length && a[side].every(id => b[side].includes(id)));
}

export function protocolRemovalWarning(original, patch, lineups, events) {
  const removed = new Set(events?.remove);
  const missing = lineups ? original.lineups.filter(old =>
    !lineups.some(row => row.player_id === old.player_id && row.team_id === old.team_id)
  ).length : 0;
  const losses = [];
  if (removed.size) losses.push(`zdarzenia (${removed.size})`);
  if (missing) losses.push(`wpisy na liście obecności (${missing})`);
  if (patch.status && (patch.home_goals === null || patch.away_goals === null)) losses.push('wynik');
  if (patch.status && patch.mvp_player_id === null) losses.push('wyróżnienie MVP');
  if (!losses.length) return '';
  const removesCards = original.events.some(e => removed.has(e.id) && ['YELLOW_CARD', 'RED_CARD'].includes(e.event_type));
  return `Zapis usunie z protokołu ${losses.join(', ')}.` +
    (removesCards ? ' Razem z kartkami znikną powiązane zawieszenia.' : '') +
    '\n\nZapisać zmiany?';
}
