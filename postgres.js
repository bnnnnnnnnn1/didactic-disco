'use strict';
const { Pool } = require('pg');
const { START, hash, owner, sanitize, applyChange, drawReward, mailItem, maxAge } = require('./storage');
const season = require('./season.json');
const today = () => Math.floor(Date.now() / 864e5);

function normalize(data = {}) {
  const p = { coins: 800, games: 0, wins: 0, owned: [], fav: [], sets: structuredClone(START), ...data };
  if (p.season !== season.id) Object.assign(p, { season: season.id, xp: 0, claimed: [], daily: 0 });
  if (p.day !== today()) Object.assign(p, { day: today(), daily: 0 });
  p.sets = p.sets.map((set) => sanitize(p, set));
  return p;
}

async function connect(connectionString) {
  const url = new URL(connectionString);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname)
    throw Error('Expected a PostgreSQL URL');
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (!local) {
    url.searchParams.set('sslmode', 'verify-full');
    url.searchParams.delete('ssl');
  }
  const pool = new Pool({
    connectionString: url.toString(),
    max: 4,
    connectionTimeoutMillis: 15000,
    idleTimeoutMillis: 15000,
    query_timeout: 20000,
    enableChannelBinding: !local,
  });
  pool.on('error', () => console.error('PostgreSQL connection interrupted. Reconnecting on next use.'));
  async function tx(fn) {
    const db = await pool.connect();
    let discard = false;
    try {
      await db.query('BEGIN');
      const out = await fn(db);
      await db.query('COMMIT');
      return out;
    } catch (e) {
      try {
        await db.query('ROLLBACK');
      } catch {
        discard = true;
      }
      throw e;
    } finally {
      db.release(discard);
    }
  }
  try {
    await tx(async (db) => {
      await db.query('SELECT pg_advisory_xact_lock(717003210)');
      await db.query(`
    CREATE TABLE IF NOT EXISTS ew_accounts(
      id text PRIMARY KEY, digest text NOT NULL,
      profile jsonb NOT NULL CHECK ((profile->>'coins')::int>=0),
      updated timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS ew_fights(
      match_id text PRIMARY KEY, players text[] NOT NULL,
      winner int NOT NULL, frames int NOT NULL, at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS ew_history(
      id text REFERENCES ew_accounts(id), day int NOT NULL, profile jsonb NOT NULL, PRIMARY KEY(id,day)
    );
    CREATE TABLE IF NOT EXISTS ew_mail(
      dest text, ref text, sender text NOT NULL, name text NOT NULL, kind text NOT NULL,
      body text NOT NULL, at bigint NOT NULL, delivered boolean NOT NULL DEFAULT false,
      PRIMARY KEY(dest,ref)
    );
    CREATE INDEX IF NOT EXISTS ew_mail_inbox ON ew_mail(dest, at DESC);
   `);
    });
  } catch (e) {
    await pool.end();
    throw e;
  }
  async function login(id, key, create = true) {
    if (!owner(id) || typeof key !== 'string' || key.length < 16 || key.length > 128) return false;
    const digest = hash(key);
    const { rows } = await pool.query('SELECT digest FROM ew_accounts WHERE id=$1', [id]);
    if (rows.length) return rows[0].digest === digest;
    if (!create || !/^[a-f0-9]{48}$/.test(key)) return false;
    const added = await pool.query(
      `INSERT INTO ew_accounts(id,digest,profile)
   SELECT $1,$2,$3::jsonb WHERE (SELECT count(*) FROM ew_accounts)<50000
   ON CONFLICT(id) DO NOTHING`,
      [id, digest, normalize()],
    );
    if (added.rowCount === 1) return true;
    return login(id, key, false);
  }
  async function profile(id, db = pool, lock = false) {
    const { rows } = await db.query(
      'SELECT profile FROM ew_accounts WHERE id=$1' + (lock ? ' FOR UPDATE' : ''),
      [id],
    );
    if (!rows.length) throw Error('Unknown player');
    return normalize(rows[0].profile);
  }
  // One daily pre-change snapshot per account. Trim by active day, even across redeploys.
  async function save(db, id, p) {
    await db.query(
      `WITH saved AS (
      INSERT INTO ew_history(id,day,profile)
      SELECT id,$2::int,profile FROM ew_accounts WHERE id=$1 ON CONFLICT DO NOTHING RETURNING day
   ), trimmed AS (
      DELETE FROM ew_history WHERE id=$1 AND day IN (
        SELECT day FROM ew_history WHERE id=$1 AND day<>$2::int ORDER BY day DESC OFFSET 6
      ) AND EXISTS (SELECT 1 FROM saved)
   ) UPDATE ew_accounts SET profile=$3::jsonb,updated=now() WHERE id=$1`,
      [id, p.day, p],
    );
  }
  function mutate(id, m) {
    return tx(async (db) => {
      const p = await profile(id, db, true);
      const result = applyChange(id, p, m);
      if (!result) return null;
      await save(db, id, p);
      return { profile: p, msg: result.msg };
    });
  }
  function finish(match, ids, winner, frames, active) {
    return tx(async (db) => {
      const added = await db.query(
        `INSERT INTO ew_fights(match_id,players,winner,frames)
     VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
        [match, ids, winner, frames],
      );
      if (!added.rowCount) return [];
      const { rows } = await db.query(
        'SELECT id,profile FROM ew_accounts WHERE id=ANY($1::text[]) ORDER BY id FOR UPDATE',
        [ids],
      );
      if (rows.length !== ids.length) throw Error('Missing participant');
      const results = [];
      for (const [i, id] of ids.entries()) {
        const p = normalize(rows.find((r) => r.id === id).profile);
        if (!active[i]) {
          results.push({ profile: p, award: { coins: 0, xp: 0 } });
          continue;
        }
        const won = i === winner,
          { xp, coins, loot } = drawReward(p, won);
        if (loot) p.owned.push(loot.id);
        p.games++;
        if (won) p.wins++;
        p.xp += xp;
        p.daily++;
        p.coins += coins;
        await save(db, id, p);
        results.push({ profile: p, award: { won, coins, xp, loot: loot?.name } });
      }
      return results;
    });
  }
  async function mail(id) {
    const { rows } = await pool.query(
      `SELECT ref AS i,sender AS "from",name AS n,kind AS t,body AS text,at::float8 AS at
      FROM ew_mail WHERE dest=$1 AND NOT delivered AND at>$2 ORDER BY at`,
      [id, Date.now() - maxAge],
    );
    return rows;
  }
  async function post(id, m) {
    const item = mailItem(id, m);
    if (!item) return false;
    return tx(async (db) => {
      await db.query('SELECT pg_advisory_xact_lock(1,hashtext($1))', [m.to]);
      const { rowCount } = await db.query(
        `INSERT INTO ew_mail(dest,ref,sender,name,kind,body,at)
    VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
        [m.to, item.i, id, item.n, item.t, item.text, item.at],
      );
      if (!rowCount) return null;
      await db.query(
        'DELETE FROM ew_mail WHERE dest=$1 AND ref IN (SELECT ref FROM ew_mail WHERE dest=$1 ORDER BY at DESC,ref DESC OFFSET 200)',
        [m.to],
      );
      return item;
    });
  }
  async function got(id, refs) {
    if (!Array.isArray(refs)) return;
    await pool.query("UPDATE ew_mail SET delivered=true,body='' WHERE dest=$1 AND ref=ANY($2::text[])", [
      id,
      refs.slice(0, 64).filter((x) => typeof x === 'string'),
    ]);
  }
  async function prune() {
    await pool.query('DELETE FROM ew_mail WHERE at<$1', [Date.now() - maxAge]);
  }
  // Operator-only import of trusted files from earlier game servers, never browser data.
  async function importData(accounts, mailboxes) {
    return tx(async (db) => {
      let profiles = 0,
        messages = 0;
      for (const row of accounts) {
        if (!owner(row.id) || !/^[a-f0-9]{64}$/.test(row.digest))
          throw Error('Invalid account in backup');
        const p = normalize(row.profile);
        const inserted = await db.query(
          'INSERT INTO ew_accounts(id,digest,profile) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
          [row.id, row.digest, p],
        );
        if (!inserted.rowCount) {
          const existing = await db.query('SELECT digest FROM ew_accounts WHERE id=$1', [row.id]);
          if (existing.rows[0].digest !== row.digest) throw Error('Account ownership conflict');
        }
        profiles += inserted.rowCount;
      }
      for (const [to, list] of Object.entries(mailboxes)) {
        if (!owner(to)) continue;
        for (const m of list.slice(-200))
          if (owner(m.from) && m.at > Date.now() - maxAge) {
            const result = await db.query(
              'INSERT INTO ew_mail(dest,ref,sender,name,kind,body,at) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING',
              [to, m.i, m.from, m.n, m.t, m.text, m.at],
            );
            messages += result.rowCount;
          }
      }
      return { profiles, messages };
    });
  }
  return { login, profile, mutate, finish, mail, post, got, prune, importData, close: () => pool.end() };
}
module.exports = { connect };
