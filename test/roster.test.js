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
    assert.equal(profile.pick, pick);
  }
  for (const pick of [-1, 10, 5.5, '5', null, undefined, NaN]) {
    assert.equal(okPick(pick), false);
    applyChange('player', profile, { k: 'prefs', pick });
    assert.equal(profile.pick, 9);
  }
});
