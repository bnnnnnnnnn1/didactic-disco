'use strict';
const { okPick } = require('./roster');
const { DatabaseSync } = require('node:sqlite');
const { createHash, randomInt } = require('node:crypto');
const fs = require('node:fs'),
  path = require('node:path');
const season = require('./season.json'),
  items = require('./catalog.json');
const catalog = new Map(items.map((q) => [q.id, q]));
const passGear = new Set(season.rewards.map((q) => q.id).filter(Boolean));
const START = [
  { trail: 'trail_fire', ko: 'ko_void', emote: 'emote_gg', relic: 'relic_sun' },
  { trail: 'trail_drive', ko: 'ko_pop', emote: 'emote_cat', relic: 'relic_wing' },
];
const BOX = /^ewsmash-vx4f-[A-Z2-9]{6}$/;
const owner = (id) => typeof id === 'string' && BOX.test(id);
const hash = (key) => createHash('sha256').update(key).digest('hex');
const name = (n) =>
  typeof n === 'string' && n.trim()
    ? n.trim().replaceAll('\0', '').slice(0, 12).toWellFormed()
    : 'Player';
const maxAge = 90 * 864e5;
const owns = (p, id) => catalog.has(id) && (catalog.get(id).price === 0 || p.owned.includes(id));
function sanitize(p, set) {
  const out = {};
  for (const type of ['skin', 'pet', 'wing', 'trail', 'aura', 'relic', 'emote', 'ko']) {
    const id = set?.[type];
    if (owns(p, id) && catalog.get(id).type === type) out[type] = id;
  }
  return out;
}
// The same transaction rules run for embedded SQLite and remote PostgreSQL.
function applyChange(id, p, m) {
  let msg;
  if (m.k === 'prefs') {
    if (typeof m.name === 'string') p.name = name(m.name);
    if (okPick(m.pick)) p.pick = m.pick;
    if (m.friends && typeof m.friends === 'object' && !Array.isArray(m.friends)) {
      p.friends = Object.fromEntries(
        Object.entries(m.friends)
          .filter(([code]) => /^[A-Z2-9]{6}$/.test(code) && !id.endsWith(code))
          .slice(0, 64)
          .map(([code, n]) => [code, name(n)]),
      );
    }
    if (Array.isArray(m.fav)) p.fav = [...new Set(m.fav.filter((i) => catalog.has(i)))];
    if (Array.isArray(m.sets) && m.sets.length === 2) p.sets = m.sets.map((s) => sanitize(p, s));
  } else if (m.k === 'buy') {
    const item = catalog.get(m.id);
    if (!item || owns(p, m.id) || item.price > p.coins || ![0, 1].includes(m.slot)) return null;
    p.owned.push(item.id);
    p.sets[m.slot][item.type] = item.id;
    p.coins -= item.price;
    msg = item.name + ' equipped';
  } else if (m.k === 'claim') {
    const t = m.tier,
      reward = season.rewards[t - 1];
    if (!Number.isInteger(t) || !reward || p.xp < t * season.step || p.claimed.includes(t)) return null;
    p.claimed.push(t);
    p.claimed.sort((a, b) => a - b);
    if (reward.coins || owns(p, reward.id)) {
      const coins = reward.coins || catalog.get(reward.id).price;
      p.coins += coins;
      msg = '+' + coins + ' EW coins';
    } else {
      p.owned.push(reward.id);
      msg = catalog.get(reward.id).name + ' unlocked';
    }
  } else return null;
  return { msg };
}
function drawReward(p, won) {
  const coins = won ? 50 : 20;
  const xp = (won ? 100 : 60) + (p.daily === 0 ? 40 : 0);
  const choices = items.filter((o) => !owns(p, o.id) && !passGear.has(o.id));
  const loot = choices.length ? choices[randomInt(choices.length)] : null;
  return { xp, coins, loot };
}
function mailItem(id, m) {
  if (
    !owner(m.to) ||
    typeof m.ref !== 'string' ||
    !/^[-\w]{1,32}$/.test(m.ref) ||
    !['req', 'acc', 'inv', 'msg'].includes(m.t) ||
    typeof m.text !== 'string'
  )
    return false;
  const item = {
    i: id + ':' + m.ref,
    from: id,
    n: name(m.n),
    t: m.t,
    text: m.text.replaceAll('\0', '').slice(0, 200).toWellFormed(),
    at: Date.now(),
  };
  return item;
}
function openStore(folder) {
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path.join(folder, 'ew-smash.sqlite'));
  db.exec(
    'PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;',
  );
  if (db.prepare('PRAGMA user_version').get().user_version > 1) throw Error('Newer database version');
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  const queries = new Map();
  function q(sql) {
    if (!queries.has(sql)) queries.set(sql, db.prepare(sql));
    return queries.get(sql);
  }
  transaction(() => {
    db.exec(`
    CREATE TABLE IF NOT EXISTS accounts(
      id TEXT PRIMARY KEY, digest TEXT NOT NULL, coins INTEGER NOT NULL DEFAULT 800 CHECK(coins>=0),
      wins INTEGER NOT NULL DEFAULT 0, games INTEGER NOT NULL DEFAULT 0,
      settings TEXT NOT NULL DEFAULT '{}', updated INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS inventory(
      id TEXT REFERENCES accounts(id), item TEXT NOT NULL, PRIMARY KEY(id,item)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS progress(
      id TEXT REFERENCES accounts(id), season INTEGER, xp INTEGER NOT NULL CHECK(xp>=0),
      day INTEGER NOT NULL, daily INTEGER NOT NULL, PRIMARY KEY(id,season)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS claims(
      id TEXT REFERENCES accounts(id), season INTEGER, tier INTEGER, at INTEGER NOT NULL,
      PRIMARY KEY(id,season,tier)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS results(
      match TEXT PRIMARY KEY, p1 TEXT REFERENCES accounts(id), p2 TEXT REFERENCES accounts(id),
      winner INTEGER NOT NULL, frames INTEGER NOT NULL, at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS mail(
      dest TEXT, ref TEXT, sender TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL,
      body TEXT NOT NULL, at INTEGER NOT NULL, delivered INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(dest,ref)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS inbox ON mail(dest,at DESC);
    CREATE TABLE IF NOT EXISTS migrations(name TEXT PRIMARY KEY);
    PRAGMA user_version=1;
  `);
    const old = path.join(folder, 'mail.json');
    if (!q("SELECT 1 FROM migrations WHERE name='mail-v1'").get()) {
      if (fs.existsSync(old)) {
        const legacy = JSON.parse(fs.readFileSync(old, 'utf8'));
        if (!legacy.keys || !legacy.box) throw Error('Invalid legacy mail database');
        for (const [id, digest] of Object.entries(legacy.keys)) {
          if (!owner(id) || !/^[a-f0-9]{64}$/.test(digest)) throw Error('Invalid legacy account');
          q('INSERT OR IGNORE INTO accounts(id,digest,updated) VALUES(?,?,?)').run(
            id,
            digest,
            Date.now(),
          );
        }
        for (const [id, box] of Object.entries(legacy.box))
          if (owner(id)) {
            for (const m of box.slice(-200))
              if (owner(m.from) && m.at > Date.now() - maxAge)
                q('INSERT OR IGNORE INTO mail VALUES(?,?,?,?,?,?,?,0)').run(
                  id,
                  m.i,
                  m.from,
                  name(m.n),
                  m.t,
                  m.text,
                  m.at,
                );
          }
      }
      q("INSERT INTO migrations VALUES('mail-v1')").run();
    }
  });
  function login(id, key, create = true) {
    if (!owner(id) || typeof key !== 'string' || key.length < 16 || key.length > 128) return false;
    const existing = q('SELECT digest FROM accounts WHERE id=?').get(id);
    if (existing) return existing.digest === hash(key);
    if (!create || !/^[0-9a-f]{48}$/.test(key) || q('SELECT count(*) n FROM accounts').get().n >= 50000)
      return false;
    q('INSERT INTO accounts(id,digest,updated) VALUES(?,?,?)').run(id, hash(key), Date.now());
    return true;
  }
  function profile(id) {
    const row = q('SELECT coins,wins,games,settings FROM accounts WHERE id=?').get(id);
    const p = q('SELECT xp,day,daily FROM progress WHERE id=? AND season=?').get(id, season.id);
    const today = Math.floor(Date.now() / 864e5),
      cfg = JSON.parse(row.settings);
    const user = {
      coins: row.coins,
      wins: row.wins,
      games: row.games,
      season: season.id,
      xp: p?.xp || 0,
      day: today,
      daily: p?.day === today ? p.daily : 0,
      claimed: q('SELECT tier FROM claims WHERE id=? AND season=? ORDER BY tier')
        .all(id, season.id)
        .map((r) => r.tier),
      owned: q('SELECT item FROM inventory WHERE id=?')
        .all(id)
        .map((r) => r.item),
      name: cfg.name,
      pick: cfg.pick,
      friends: cfg.friends,
      fav: cfg.fav || [],
      sets: cfg.sets || START,
    };
    user.sets = user.sets.map((s) => sanitize(user, s));
    return user;
  }
  function save(id, p) {
    const settings = JSON.stringify({
      name: p.name,
      pick: p.pick,
      friends: p.friends,
      sets: p.sets,
      fav: p.fav,
    });
    q('UPDATE accounts SET settings=?,coins=?,updated=? WHERE id=?').run(
      settings,
      p.coins,
      Date.now(),
      id,
    );
  }
  function mutate(id, m) {
    return transaction(() => {
      const p = profile(id);
      const count = p.owned.length;
      const result = applyChange(id, p, m);
      if (!result) return null;
      const { msg } = result;
      if (m.k === 'claim')
        q('INSERT INTO claims VALUES(?,?,?,?)').run(id, season.id, m.tier, Date.now());
      if (p.owned.length > count) q('INSERT INTO inventory VALUES(?,?)').run(id, p.owned.at(-1));
      save(id, p);
      return { profile: profile(id), msg };
    });
  }
  function finish(match, ids, winner, frames, active) {
    return transaction(() => {
      const now = Date.now();
      const done = q('INSERT OR IGNORE INTO results VALUES(?,?,?,?,?,?)').run(
        match,
        ids[0],
        ids[1] || null,
        winner,
        frames,
        now,
      );
      if (!done.changes) return [];
      return ids.map((id, i) => {
        const p = profile(id);
        if (!active[i]) return { profile: p, award: { xp: 0, coins: 0 } };
        const won = i === winner;
        const { coins, xp, loot } = drawReward(p, won);
        if (loot) q('INSERT INTO inventory VALUES(?,?)').run(id, loot.id);
        q('UPDATE accounts SET coins=coins+?,wins=wins+?,games=games+1,updated=? WHERE id=?').run(
          coins,
          +won,
          now,
          id,
        );
        q('INSERT OR REPLACE INTO progress VALUES(?,?,?,?,?)').run(
          id,
          season.id,
          p.xp + xp,
          p.day,
          p.daily + 1,
        );
        return { profile: profile(id), award: { won, coins, xp, loot: loot?.name } };
      });
    });
  }
  function mail(id) {
    return q(
      'SELECT ref AS i,sender AS "from",name AS n,type AS t,body AS text,at FROM mail WHERE dest=? AND delivered=0 AND at>? ORDER BY at',
    ).all(id, Date.now() - maxAge);
  }
  function post(id, m) {
    const item = mailItem(id, m);
    if (!item) return false;
    return transaction(() => {
      const row = q('INSERT OR IGNORE INTO mail VALUES(?,?,?,?,?,?,?,0)').run(
        m.to,
        item.i,
        id,
        item.n,
        item.t,
        item.text,
        item.at,
      );
      if (!row.changes) return null;
      q(
        'DELETE FROM mail WHERE rowid IN (SELECT rowid FROM mail WHERE dest=? ORDER BY at DESC,rowid DESC LIMIT -1 OFFSET 200)',
      ).run(m.to);
      return item;
    });
  }
  function got(id, refs) {
    if (Array.isArray(refs))
      transaction(() => {
        for (const ref of refs.slice(0, 64))
          if (typeof ref === 'string')
            q("UPDATE mail SET delivered=1,body='' WHERE dest=? AND ref=?").run(id, ref);
      });
  }
  function prune() {
    q('DELETE FROM mail WHERE at<?').run(Date.now() - maxAge);
  }
  prune();
  return { db, login, profile, mutate, finish, mail, post, got, prune, close: () => db.close() };
}
module.exports = {
  openStore,
  owner,
  name,
  sanitize,
  catalog,
  START,
  hash,
  maxAge,
  applyChange,
  drawReward,
  mailItem,
};
