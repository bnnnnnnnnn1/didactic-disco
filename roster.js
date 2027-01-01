'use strict';

// Pick IDs are persisted in saves and sent over the wire. Append new fighters.
// The sprite palette and the family of shared animations are independent of ID.
const ROSTER = [
  { name: 'Eww Gaming', short: 'EWW', pal: 0, base: 0, color: '#2bff66', height: 158 },
  { name: 'Vantax', short: 'VANTAX', pal: 2, base: 1, color: '#a64dff', height: 158 },
  { name: 'CMGAMER', short: 'CM', pal: 1, base: 2, color: '#aaff00', height: 146 },
  { name: 'Vyndigo', short: 'VYNDIGO', pal: 4, base: 3, color: '#dfe6f0', height: 125 },
  { name: 'TEXOS', short: 'TEXOS', pal: 5, base: 4, color: '#ffffff', height: 150 },
  { name: 'Rave_the_racer', short: 'RAVE', pal: 6, locked: true, base: 0, color: '#ff8045', height: 149 },
  { name: 'Nova', short: 'NOVA', pal: 7, locked: true, base: 4, color: '#b875ff', height: 172 },
  { name: 'Gretz', short: 'GRETZ', pal: 8, locked: true, base: 0, color: '#ff4053', height: 157 },
  { name: 'Awakened Eww_Gaming', short: 'AWK EWW', pal: 9, locked: true, base: 0, color: '#39ffbb', height: 180 },
  { name: 'Awakened Vyndigo', short: 'AWK VYN', pal: 10, locked: true, base: 3, color: '#56dfff', height: 153 },
];
const okPick = (p) => Number.isInteger(p) && p >= 0 && p < ROSTER.length && !ROSTER[p].locked;
module.exports = { ROSTER, okPick };
