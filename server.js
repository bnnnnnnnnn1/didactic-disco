'use strict';
// Ew Smash Overdrive • season 01. One game process per database.
const http = require('node:http'),
  fs = require('node:fs'),
  path = require('node:path');
const { randomInt, randomUUID } = require('node:crypto');
const { WebSocketServer } = require('ws');
const { Round, check, picks } = require('./round');
const { openStore, owner, name, sanitize, catalog } = require('./storage');
const { snapshot } = require('./backup');
const PAGE = path.join(__dirname, 'ew_smash.html');
const seed = () => randomInt(0x100000000),
  ticket = () => ({ id: randomUUID(), seed: seed() });
const send = (ws, m) => {
  if (ws.readyState === 1) {
    if (ws.bufferedAmount > 524288) return ws.terminate();
    ws.send(JSON.stringify(m));
  }
};
const { okPick: pick } = require('./roster');
const map = (n) => check(n, 5, -1);
function createGame({
  dir = process.env.DATA_DIR || __dirname,
  now = () => performance.now(),
  origin = process.env.PUBLIC_ORIGIN,
  storage,
} = {}) {
  const store = storage || openStore(dir),
    activeWrites = new Set(),
    players = new Map(),
    queue = new Set();
  const server = http.createServer((req, res) => {
    const url = req.url.split('?')[0];
    if (url === '/health') return res.end('ok');
    if (url !== '/' && url !== '/ew_smash.html') {
      res.writeHead(404);
      return res.end();
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      "frame-ancestors 'none'; object-src 'none'; base-uri 'none'; connect-src 'self' data: blob:",
    );
    fs.createReadStream(PAGE)
      .on('error', () => {
        res.statusCode = 500;
        res.end('ew_smash.html missing');
      })
      .pipe(res);
  });
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: 8192,
    perMessageDeflate: false,
    verifyClient({ req }) {
      if (wss.clients.size >= 500) return false;
      const o = req.headers.origin;
      return origin
        ? o === origin
        : !!req.headers.host && ['http://', 'https://'].some((p) => o === p + req.headers.host);
    },
  });
  function sync(w, extra = {}) {
    if (extra.profile) w.profile = extra.profile;
    send(w, { k: 'profile', profile: w.profile, ...extra });
  }
  function drop(ch) {
    for (const [i, w] of ch.sockets.entries()) {
      w.links.delete(ch.id);
      if (w.party === ch) w.party = null;
      send(w, { k: 'close', c: ch.id, f: ch.sockets[1 - i].id });
    }
    ch.round = null;
  }
  function pair(a, b, id, queued = false) {
    if (!b || a === b || [a, b].some((w) => w.links.has(id) || w.links.size >= 64)) return;
    const ch = {
      id,
      sockets: [a, b],
      queued,
      ack: queued,
      hi: queued,
      ep: 0,
      ready: false,
      rm: new Set(),
      last: now(),
    };
    for (const w of ch.sockets) w.links.set(id, ch);
    return ch;
  }
  function relay(ch, i, d) {
    send(ch.sockets[1 - i], { k: 'data', c: ch.id, f: ch.sockets[i].id, d });
  }
  function abortSolo(w, why = 'Round could not be verified') {
    if (!w.solo) return;
    send(w, { k: 'invalid', id: w.solo.config.id, why });
    w.solo = null;
  }
  // Keep both players in sync while a verified result commits. Input simulation never queries SQL.
  function finish(round) {
    const write = Promise.resolve(round.settle(store))
      .then((updates) => {
        updates.forEach((u, i) => sync(round.players[i], { ...u, result: round.config.id }));
      })
      .catch(() => {
        console.error('Match settlement unavailable. Check the database connection.');
        for (const w of round.players) {
          send(w, {
            k: 'invalid',
            id: round.config.id,
            why: 'Save interrupted. Reconnect to check your pass',
          });
          w.close(1011, 'Save interrupted');
        }
      })
      .finally(() => activeWrites.delete(write));
    activeWrites.add(write);
    for (const w of round.players) w.saving = write;
    return write;
  }
  function party(ch, i, d) {
    const w = ch.sockets[i],
      other = ch.sockets[1 - i],
      t = d.t;
    if (
      t === 'st' &&
      !ch.party &&
      ['menu', 'party', 'fight'].includes(d.state) &&
      pick(d.pick) &&
      ['none', 'friend', 'pending', 'removed'].includes(d.rel)
    )
      return relay(ch, i, {
        t,
        state: d.state,
        pick: d.pick,
        name: name(d.name),
        rel: d.rel,
        re: !!d.re,
      });
    if (t === 'bye') return drop(ch);
    if (!ch.party) {
      if (['unf', 'cx', 'no'].includes(t))
        return relay(ch, i, { t, why: ['busy', 'no', 'fight'].includes(d.why) ? d.why : 'no' });
      if (t === 'inv' && i === 0 && pick(d.pick)) {
        ch.invited = true;
        return relay(ch, i, { t, name: name(d.name), pick: d.pick });
      }
      if (t === 'hi' && i === 1 && ch.invited && pick(d.pick)) {
        ch.hi = true;
        ch.guest = d.pick;
        return relay(ch, i, { t, name: name(d.name), pick: d.pick });
      }
      if (t === 'outfit' && ch.hi) {
        ch.look = sanitize(w.profile, d.look);
        return;
      }
      if (
        t !== 'party' ||
        i !== 0 ||
        !ch.hi ||
        !picks(d.picks) ||
        !map(d.map) ||
        d.picks[1] !== ch.guest ||
        ch.sockets.some((s) => s.party)
      )
        return;
      for (const s of ch.sockets) {
        s.party = ch;
        queue.delete(s);
        abortSolo(s);
      }
      ch.party = true;
      ch.picks = d.picks;
      ch.map = d.map;
      ch.lobby = now();
      relay(ch, 0, { t, picks: ch.picks, map: ch.map });
      if (ch.look) relay(ch, 0, { t: 'outfit', look: ch.look });
      return;
    }
    if (t === 'rtc') return relay(ch, i, { t, s: d.s });
    if (t === 'rtcReady') {
      ch.rtcReady ||= new Set();
      ch.rtcReady.add(i);
      if (ch.rtcReady.size === 2 && !ch.rtcDirect) {
        ch.rtcDirect = true;
        relay(ch, 0, { t: 'rtcGo' });
        relay(ch, 1, { t: 'rtcGo' });
      }
      return;
    }
    if ((t === 'ping' || t === 'pong') && Number.isFinite(d.s)) return relay(ch, i, { t, s: d.s });
    if (t === 'away') return relay(ch, i, { t, v: !!d.v });
    if (t === 'say' && ['GG', 'NICE!', 'OOF', 'ONE SEC', 'GO GO!'].includes(d.s))
      return relay(ch, i, { t, s: d.s });
    if (t === 'sticker') return relay(ch, i, { t });
    if (t === 'lobby' && ch.finished) {
      ch.lobby = now();
      ch.finished = false;
      ch.ready = false;
      ch.rm.clear();
      return relay(ch, i, { t });
    }
    if (t === 'rm' && ch.finished && ch.ep === d.ep) {
      ch.rm.add(i);
      return relay(ch, i, { t, ep: ch.ep });
    }
    if (t === 'started' && i === 1 && ch.round && ch.ep === d.ep)
      return relay(ch, 0, { t, ep: ch.ep });
    if (t === 'cancelGo' && i === 0 && ch.round && ch.ep === d.ep) {
      ch.round = null;
      ch.ready = false;
      ch.finished = false;
      relay(ch, 0, { t: 'lobby' });
      relay(ch, 1, { t: 'lobby' });
      return;
    }
    if (ch.round) {
      const r = ch.round;
      if (d.ep !== ch.ep) return;
      if (t === 'i') {
        if (!r.input(i, d, now())) return drop(ch);
        relay(ch, i, { t, ep: ch.ep, f: d.f, m: d.m });
        if (r.winner >= 0) {
          finish(r);
          ch.round = null;
          ch.finished = true;
        }
      } else if (t === 'c' && r.history.has(d.f) && r.history.get(d.f) !== d.h) drop(ch);
      return;
    }
    if (t === 'go' && i === 0) {
      const ok = ch.finished ? ch.rm.size === 2 : ch.ready || (ch.queued && now() - ch.lobby >= 19500);
      if (!ok || !check(d.d, 12, 2))
        return relay(ch, 1, { t: 'goDenied', reason: ok ? 'delay' : 'not_ready' });
      const cfg = {
        t,
        id: randomUUID(),
        ep: ++ch.ep,
        seed: seed(),
        d: d.d,
        map: ch.map,
        picks: ch.picks.slice(),
        names: ch.sockets.map((s) => s.profile.name || 'Player'),
      };
      ch.round = new Round(cfg, ch.sockets, now());
      ch.finished = ch.ready = false;
      ch.rm.clear();
      relay(ch, 0, cfg);
      relay(ch, 1, cfg);
      return;
    }
    if (ch.finished) return;
    if (t === 'outfit') return relay(ch, i, { t, look: sanitize(w.profile, d.look) });
    if (t === 'ready' && i === 1) {
      ch.ready = !!d.v;
      return relay(ch, i, { t, v: ch.ready });
    }
    if (t === 'pick' && pick(d.p)) {
      if (i === 1) ch.ready = false;
      ch.picks[i] = d.p;
      return relay(ch, i, { t, p: d.p });
    }
    if (t === 'map' && i === 0 && map(d.m)) {
      ch.map = d.m;
      return relay(ch, i, { t, m: d.m });
    }
  }
  async function message(w, m) {
    if (w.saving) {
      await w.saving;
      w.saving = null;
    }
    if (w.readyState !== 1) return;
    const k = m.k;
    if (!w.id) {
      if (k === 'recover') {
        send(w, { k: 'recovery', valid: (await store.login(m.id, m.key, false)) && !players.has(m.id) });
        return w.close();
      }
      if (k !== 'hello' || players.has(m.id) || !(await store.login(m.id, m.key))) {
        send(w, { k: 'taken' });
        return w.close();
      }
      const profile = await store.profile(m.id);
      if (w.readyState !== 1) return;
      if (players.has(m.id)) {
        send(w, { k: 'taken' });
        return w.close();
      }
      w.profile = profile;
      w.id = m.id;
      w.ticket = ticket();
      players.set(w.id, w);
      send(w, { k: 'ready' });
      sync(w, { ticket: w.ticket, initial: true });
      const items = await store.mail(w.id);
      if (items.length) send(w, { k: 'mail', items });
      return;
    }
    if (k === 'solo' && !w.party) {
      if (
        m.id !== w.ticket.id ||
        !picks(m.picks) ||
        !map(m.map) ||
        !check(m.cpu, 7, 1) ||
        ++w.starts > 8
      )
        return w.close();
      const relic = catalog.get(w.profile.sets[0].relic)?.key || null;
      const cfg = { ...w.ticket, picks: m.picks, map: m.map, cpu: m.cpu, relic };
      w.solo = new Round(cfg, [w], now());
      w.ticket = ticket();
      return send(w, { k: 'ticket', ticket: w.ticket });
    }
    if (k === 'frames') {
      if (!w.solo || w.solo.config.id !== m.id) return;
      if (!w.solo.solo(m, now())) return abortSolo(w);
      if (w.solo.winner >= 0) {
        finish(w.solo);
        w.solo = null;
      }
      return;
    }
    if (k === 'abandon') {
      if (w.solo?.config.id === m.id) w.solo = null;
      return;
    }
    if (['prefs', 'claim', 'buy'].includes(k)) {
      if (++w.writes > 40) return w.close();
      const result = await store.mutate(w.id, m);
      if (result) w.profile = result.profile;
      if (k !== 'prefs') sync(w, { ...result, op: k, failed: !result });
      return;
    }
    if (k === 'post' && ++w.posts <= 20) {
      const item = await store.post(w.id, m);
      if (item === false) return;
      const p = players.get(m.to);
      if (item && p) send(p, { k: 'mail', items: [item] });
      return send(w, { k: 'sent', ref: m.ref });
    }
    if (k === 'got' && ++w.got <= 40) return store.got(w.id, m.ids);
    if (k === 'list' && ++w.lists <= 12)
      return send(w, {
        k: 'list',
        users: [...players.values()]
          .filter((p) => p !== w && !p.party && !p.solo)
          .slice(0, 80)
          .map((p) => [p.id.slice(-6), p.profile.name || 'Player']),
      });
    if (k === 'cancel') return queue.delete(w);
    if (k === 'queue' && !w.party && pick(m.pick) && !queue.has(w)) {
      w.pick = m.pick;
      const host = queue.values().next().value;
      if (!host) return queue.add(w);
      queue.delete(host);
      const ch = pair(host, w, randomUUID(), true);
      if (!ch) {
        send(host, { k: 'cancel' });
        return send(w, { k: 'cancel' });
      }
      ch.guest = w.pick;
      for (const [me, self] of ch.sockets.entries()) {
        const o = ch.sockets[1 - me];
        send(self, {
          k: 'paired',
          me,
          f: o.id,
          c: ch.id,
          pick: o.pick,
          name: o.profile.name || 'Player',
        });
      }
      return;
    }
    if (typeof m.c !== 'string' || !/^[-\w]{1,48}$/.test(m.c) || !owner(m.to)) return;
    if (k === 'open') {
      if (++w.opens > 100) return w.close();
      const ch = pair(w, players.get(m.to), m.c);
      if (!ch) return send(w, { k: 'gone', c: m.c, f: m.to });
      return send(ch.sockets[1], { k, c: m.c, f: w.id });
    }
    const ch = w.links.get(m.c);
    if (!ch) return;
    const i = ch.sockets.indexOf(w),
      other = ch.sockets[1 - i];
    if (other.id !== m.to) return;
    ch.last = now();
    if (k === 'close') return drop(ch);
    if (k === 'ack' && i === 1 && !ch.ack) {
      ch.ack = true;
      return send(other, { k, c: m.c, f: w.id });
    }
    if (k === 'data' && ch.ack && m.d && typeof m.d.t === 'string') party(ch, i, m.d);
  }
  wss.on('connection', (w) => {
    Object.assign(w, {
      alive: true,
      openedAt: Date.now(),
      pending: Promise.resolve(),
      queued: 0,
      links: new Map(),
      count: 0,
      posts: 0,
      got: 0,
      lists: 0,
      starts: 0,
      opens: 0,
      writes: 0,
    });
    w.on('pong', () => (w.alive = true));
    w.on('error', () => {});
    w.on('message', (raw, binary) => {
      if (++w.count > 240 || binary) return w.terminate();
      let m;
      try {
        m = JSON.parse(raw);
      } catch {
        return;
      }
      if (!m || typeof m.k !== 'string') return;
      if (++w.queued > 300) return w.terminate();
      // Serialize one player's requests, leaving other sockets and matches independent.
      w.pending = w.pending
        .then(() => message(w, m))
        .catch(() => {
          console.error('Game operation failed. Check the database and server configuration.');
          w.terminate();
        })
        .finally(() => w.queued--);
    });
    w.on('close', () => {
      if (players.get(w.id) === w) players.delete(w.id);
      queue.delete(w);
      for (const ch of w.links.values()) drop(ch);
    });
  });
  const timers = [
    setInterval(() => {
      for (const w of wss.clients) w.count = 0;
    }, 1000),
    setInterval(() => {
      for (const w of wss.clients) {
        if (!w.alive || (!w.id && Date.now() - w.openedAt > 25000)) {
          w.terminate();
          continue;
        }
        w.ping();
        w.alive = false;
        w.posts = w.got = w.lists = w.starts = w.opens = w.writes = 0;
        if (w.solo && now() - w.solo.last > 600000) abortSolo(w, 'Round expired');
        for (const ch of w.links.values())
          if ((!ch.party && now() - ch.last > 35000) || (ch.round && now() - ch.round.last > 45000))
            drop(ch);
      }
    }, 10000),
  ];
  let copying;
  async function maintain() {
    if (copying) return;
    try {
      store.prune();
      copying = snapshot(store.db, process.env.BACKUP_DIR || path.join(dir, 'backups'));
      await copying;
    } catch (e) {
      console.error('Backup failed', e.message);
    } finally {
      copying = null;
    }
  }
  if (storage) {
    timers.push(
      setInterval(() => store.prune().catch(() => console.error('Mailbox cleanup failed')), 864e5),
    );
  } else if (require.main === module) {
    timers.push(setInterval(maintain, 864e5));
    const backupDir = process.env.BACKUP_DIR || path.join(dir, 'backups');
    if (
      !fs.existsSync(backupDir) ||
      !fs
        .readdirSync(backupDir)
        .some((n) => /^ew-\d{13}\.sqlite$/.test(n) && Number(n.slice(3, 16)) > Date.now() - 864e5)
    )
      maintain();
  }
  async function stop() {
    timers.forEach(clearInterval);
    const pending = [...wss.clients].map((w) => w.pending);
    for (const w of wss.clients) w.terminate();
    wss.close();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    await copying?.catch(() => {});
    await Promise.allSettled(pending);
    await Promise.allSettled(activeWrites);
    await store.close();
  }
  return { server, stop };
}
async function main() {
  process.umask(0o077);
  const url = process.env.DATABASE_URL?.trim(),
    isRender = !!(
      process.env.RENDER ||
      process.env.RENDER_SERVICE_ID ||
      process.env.RENDER_EXTERNAL_URL
    );
  if (!url && isRender) {
    console.error(
      'Missing DATABASE_URL. Paste the Neon connection string in Render > Environment and redeploy.',
    );
    process.exitCode = 1;
    return;
  }
  let storage;
  if (url) {
    try {
      storage = await require('./postgres').connect(url);
      console.log('PostgreSQL ready. Player saves are external.');
    } catch (e) {
      console.error(
        'PostgreSQL setup failed. Check DATABASE_URL and database access. No local fallback.',
        /^[A-Z0-9_]{3,24}$/.test(e.code) ? e.code : '',
      );
      process.exitCode = 1;
      return;
    }
  } else console.log('Local mode with SQLite.');
  const game = createGame({ storage }),
    port = Number(process.env.PORT) || 3000;
  game.server.listen(port, '0.0.0.0', () => console.log('Ew Smash listening on port ' + port));
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.once(signal, () => game.stop().then(() => process.exit(0)));
}
if (require.main === module)
  main().catch(() => {
    console.error('Unable to start game. Check setup.');
    process.exit(1);
  });
module.exports = { createGame };
