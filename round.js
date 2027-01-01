'use strict';
const createRound = require('./referee');
const { randomUUID } = require('node:crypto');
const { okPick } = require('./roster');
const mask = (m) => Number.isInteger(m) && m >= 0 && m <= 4095;
const check = (n, max, min = 0) => Number.isInteger(n) && n >= min && n <= max;
const picks = (a) => Array.isArray(a) && a.length === 2 && okPick(a[0]) && okPick(a[1]);
class Round {
  constructor(config, players, now) {
    this.id = randomUUID();
    this.players = players;
    this.config = config;
    this.sim = createRound(config);
    this.active = [0, 0];
    this.actions = [0, 0];
    this.count = 0;
    this.pending = [[], []];
    this.history = new Map();
    this.clock = players.map(() => ({ last: now, credit: 90, next: config.d || 0 }));
    this.start = this.last = now;
    this.winner = -1;
    for (let i = 0; i < config.d; i++) this.step(0, 0);
  }
  accept(i, f, len, now) {
    const c = this.clock[i];
    if (!c || this.winner !== -1 || f !== c.next || f + len > 108000) return false;
    const budget = Math.min(90, c.credit + (now - c.last) * 0.0605);
    if (budget < len) return false;
    c.last = this.last = now;
    c.next += len;
    c.credit = budget - len;
    return true;
  }
  step(a, b) {
    if (this.sim.fighting)
      for (const [i, m] of [a, b].entries()) {
        if (m) this.active[i]++;
        if (m & 4032) this.actions[i]++;
      }
    this.winner = this.sim.step(a, b);
    if (++this.count % 120 === 0) {
      this.history.set(this.count, this.sim.state());
      this.history.delete(this.count - 600);
    }
  }
  solo(m, now) {
    const v = m.keys;
    if (
      !Array.isArray(v) ||
      !check(v.length, 12, 1) ||
      !v.every(mask) ||
      !this.accept(0, m.f, v.length, now)
    )
      return false;
    for (const k of v) {
      if (this.winner !== -1) return false;
      this.step(k, 0);
    }
    return this.sim.state() === m.h && !!m.end === (this.winner !== -1);
  }
  input(i, m, now) {
    if (!mask(m.m) || !this.accept(i, m.f, 1, now) || this.pending[i].length >= 60) return false;
    this.pending[i].push(m.m);
    while (this.pending.every((a) => a.length))
      this.step(this.pending[0].shift(), this.pending[1].shift());
    return true;
  }
  settle(store) {
    if (this.winner < 0) return [];
    return store.finish(
      this.id,
      this.players.map((w) => w.id),
      this.winner,
      this.count,
      this.active.map((frames, i) => this.sim.contact && frames >= 30 && this.actions[i] >= 1),
    );
  }
}
module.exports = { Round, check, picks };
