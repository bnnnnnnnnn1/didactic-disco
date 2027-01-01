'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const createRound = require('../referee');
const { ROSTER } = require('../roster');

test('every matchup survives the intro and exchanges inputs in the referee', () => {
  const moves = [128, 64, 512, 64, 2048, 1024, 32, 256];
  for (const a of ROSTER.keys()) {
    for (const b of ROSTER.keys()) {
      const game = createRound({ seed: 23, picks: [a, b], map: (a + b) % 6 });
      const initial = game.state();
      for (let t = 0; t < 360; t++) {
        const index = Math.floor(t / 35);
        const move = t % 35 === 0 ? moves[index % moves.length] : 0;
        game.step(move | (t < 50 ? 2 : 0), move | (t < 50 ? 1 : 0));
      }
      assert.notEqual(game.state(), initial, 'stalled matchup ' + a + '/' + b);
    }
  }
});
