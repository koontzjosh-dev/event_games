// Time-trial levels. A level is just data: a fixed seed (identical course for
// every attempt, which is what makes ghosts fair), a duration, and the look.
// Add more by appending here; `theme` and `timeOfDay` refer to render/themes.js.
// `code` is the level number on the online leaderboard (1 is Endless). Never reuse or renumber one.

export const LEVELS = [
  {
    id: 'golden-dunes',
    code: 2,
    name: 'Golden Dunes',
    blurb: 'Warm sand and wide open lines.',
    seed: 20261,
    duration: 90,
    theme: 'desert',
    timeOfDay: 'day',
  },
  {
    id: 'ember-ridge',
    code: 3,
    name: 'Ember Ridge',
    blurb: 'Sunset chasms and long rails.',
    seed: 77123,
    duration: 120,
    theme: 'desert',
    timeOfDay: 'dusk',
  },
  {
    id: 'moonlit-drift',
    code: 4,
    name: 'Moonlit Drift',
    blurb: 'Quiet night, sharp rocks.',
    seed: 90411,
    duration: 90,
    theme: 'desert',
    timeOfDay: 'night',
  },
];

export const levelById = (id) => LEVELS.find((l) => l.id === id);
