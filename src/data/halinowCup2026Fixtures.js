// Also used by the static route generator. Team numbers follow the draw.
const slug = 'halinow-2026';
const date = '2026-12-20';
const draw = [
  { id: 'A', start: 8, end: 10,
    names: ['Majanowscy i Partnerzy', 'Zefir Rżyska', 'Sami Swoi', 'PKS Victoria Zerzeń', 'Pompa Team'] },
  { id: 'B', start: 10, end: 12,
    names: ['Torpeda Świder', 'Łabędzie', 'RMB Bulls', 'NGKS Betoniarze', 'RKS Mitoman'] },
  { id: 'C', start: 12, end: 15,
    names: ['DTZ Mińsk Maz.', 'Pioruny', 'Alo Matcha', 'Drakkart ST', 'Sportowe Zakapiory', 'Underdog'] },
  { id: 'D', start: 15, end: 18,
    names: ['MBM Team', 'Sportowa Struga', 'Fanatycy Futbolu', 'Don Kondons', 'Białe Rekiny', 'UKS Naprzód'] },
];

// Printed schedule, 16 December. Numbers are draw positions, not standings.
const five = [[1, 2], [3, 4], [1, 5], [2, 3], [5, 4], [3, 1], [4, 2], [5, 3], [4, 1], [2, 5]];
const firstPhase = {
  A: five, B: five,
  C: [[1, 2], [6, 3], [5, 4], [1, 6], [2, 5], [4, 3], [5, 1], [6, 4], [3, 2], [1, 4], [5, 3], [2, 6], [3, 1], [4, 2], [6, 5]],
  D: [[1, 2], [3, 4], [5, 6], [1, 3], [2, 5], [6, 4], [5, 1], [3, 6], [4, 2], [1, 6], [5, 4], [2, 3], [4, 1], [6, 2], [3, 5]],
};

const clock = minutes => [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, '0')).join(':');
const teams = draw.flatMap(({ id, names }) => names.map((name, index) => ({
  id: id + (index + 1), name, shortName: name.length > 15 ? name.split(' ')[0] : name, players: [],
})));
const groups = draw.map(({ id, names, start, end }) => ({
  id, name: 'Grupa ' + id, timeWindow: clock(start * 60) + '–' + clock(end * 60),
  phase: 0, phaseName: 'I faza', advancing: 2, teamIds: names.map((_, index) => id + (index + 1)),
}));

const place = ([groupId, rank]) => ({ type: 'group', groupId, position: Number(rank) });
const fixture = (id, time, details) => Object.assign({
  id, kickoff: date + 'T' + time + ':00+01:00', status: 'scheduled', court: '',
  homeTeamId: null, awayTeamId: null, homeScore: null, awayScore: null,
  homePenalties: null, awayPenalties: null, events: [],
}, details);
const matches = draw.flatMap(({ id, start }) => firstPhase[id].map(([home, away], index) =>
  fixture(id + '-' + (index + 1), clock(start * 60 + index * 12), {
    stage: 'group', groupId: id, homeTeamId: id + home, awayTeamId: id + away,
  })));

// Two consecutive fixtures per group on one court. Do not invent teams for unfilled places.
for (const [id, positions, offset] of [['E', ['A1', 'B2', 'C1', 'D2'], 0], ['F', ['A2', 'B1', 'C2', 'D1'], 24]]) {
  const teamSources = positions.map(place);
  const start = 18 * 60 + offset;
  groups.push({ id, name: 'Grupa ' + id, timeWindow: clock(start) + '–' + clock(start + 120),
    phase: 1, phaseName: 'Grupy ćwierćfinałowe', advancing: 2, teamIds: [], teamSources });
  const pairs = [[0, 1], [2, 3], [0, 2], [1, 3], [0, 3], [1, 2]];
  pairs.forEach(([home, away], i) => {
    const time = clock(start + Math.floor(i / 2) * 48 + i % 2 * 12);
    matches.push(fixture(id + '-' + (i + 1), time, {
      stage: 'group', groupId: id, homeSource: teamSources[home], awaySource: teamSources[away],
    }));
  });
}

const medalGame = (stage, stageLabel, type) => ({
  stage, stageLabel, homeSource: { type, matchId: 'SF-1' }, awaySource: { type, matchId: 'SF-2' },
});
matches.push(
  fixture('SF-1', '20:24', { stage: 'semifinal', stageLabel: 'Półfinał 1', homeSource: place('E1'), awaySource: place('F2') }),
  fixture('SF-2', '20:36', { stage: 'semifinal', stageLabel: 'Półfinał 2', homeSource: place('E2'), awaySource: place('F1') }),
  fixture('third', '20:48', medalGame('third', 'Mecz o 3. miejsce', 'loser')),
  fixture('final', '21:00', medalGame('final', 'Finał', 'winner')),
);
matches.sort((a, b) => Date.parse(a.kickoff) - Date.parse(b.kickoff));
module.exports = { slug, name: 'Halinów Cup 2026', date, teams, groups, matches };
