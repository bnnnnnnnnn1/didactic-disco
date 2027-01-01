'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ROSTER, okPick } = require('../roster');
const { applyChange } = require('../storage');

test('saved picks keep their identity and all ten fighters have distinct sprite palettes', () => {
  assert.deepEqual(ROSTER.map(f => f.name), [
    'Eww Gaming', 'Vantax', 'CMGAMER', 'Vyndigo', 'TEXOS',
    'Rave_the_racer', 'Nova', 'Gretz', 'Awakened Eww_Gaming', 'Awakened Vyndigo',
  ]);
  assert.equal(new Set(ROSTER.map(f => f.pal)).size, ROSTER.length);
  const profile = {};
  for (const pick of ROSTER.keys()) {
    applyChange('player', profile, { k: 'prefs', pick });
    assert.equal(profile.pick, pick < 5 ? pick : 4);
  }
  for (const pick of [-1, 10, 5.5, '5', null, undefined, NaN]) {
    assert.equal(okPick(pick), false);
    applyChange('player', profile, { k: 'prefs', pick });
    assert.equal(profile.pick, 4);
  }
});

test('duels and CPU tickets accept only unlocked fighter IDs, including mirrors', () => {
  const { picks } = require('../round');
  for (const a of ROSTER.keys())
    for (const b of ROSTER.keys()) assert.equal(picks([a, b]), a < 5 && b < 5);
  for (const bad of [null, [], [5], [5, 6, 7], [1, -1], [10, 4], [0, 9.1], ['7', 2], [, 4]])
    assert.equal(picks(bad), false);
});

test('standalone HTML has the same fighter metadata as the referee', () => {
  const fs = require('node:fs');
  const html = fs.readFileSync(require.resolve('../ew_smash.html'), 'utf8');
  const roster = fs.readFileSync(require.resolve('../roster'), 'utf8');
  const declaration = source => source.match(/const ROSTER = \[[\s\S]*?\];/)[0];
  assert.equal(declaration(html), declaration(roster));
});
