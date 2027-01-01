'use strict';
// Run on an operator's computer with a trusted server snapshot. Browser save files are never accepted.
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const { connect } = require('./postgres');
const season = require('./season.json');
function readBackup(file) {
  if (file.endsWith('.json')) {
    const { keys, box } = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!keys || !box) throw Error('Invalid legacy mail');
    return { accounts: Object.entries(keys).map(([id, digest]) => ({ id, digest })), mail: box };
  }
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const accounts = [],
      mail = {};
    const progress = db.prepare('SELECT xp,day,daily FROM progress WHERE id=? AND season=?');
    const claim = db.prepare('SELECT tier FROM claims WHERE id=? AND season=? ORDER BY tier');
    const gear = db.prepare('SELECT item FROM inventory WHERE id=?');
    for (const row of db.prepare('SELECT id,digest,settings,coins,games,wins FROM accounts').all()) {
      const { id, digest, coins, games, wins } = row;
      const p = progress.get(id, season.id);
      const profile = {
        ...JSON.parse(row.settings),
        coins,
        games,
        wins,
        season: season.id,
        xp: 0,
        ...p,
        owned: gear.all(id).map((r) => r.item),
        claimed: claim.all(id, season.id).map((r) => r.tier),
      };
      accounts.push({ id, digest, profile });
    }
    for (const { dest, ...message } of db
      .prepare(
        'SELECT dest,ref AS i,sender AS "from",name AS n,type AS t,body AS text,at FROM mail WHERE delivered=0 ORDER BY at',
      )
      .all()) {
      (mail[dest] ||= []).push(message);
    }
    return { accounts, mail };
  } finally {
    db.close();
  }
}
async function main() {
  if (!process.env.DATABASE_URL || !process.argv[2] || !fs.existsSync(process.argv[2])) {
    console.error('Provide DATABASE_URL and the path to a trusted mail.json or SQLite snapshot.');
    process.exitCode = 1;
    return;
  }
  const { accounts, mail } = readBackup(process.argv[2]);
  const store = await connect(process.env.DATABASE_URL);
  try {
    const result = await store.importData(accounts, mail);
    console.log('Imported profiles', result.profiles, 'and mail', result.messages);
  } finally {
    await store.close();
  }
}
if (require.main === module)
  main().catch(() => {
    console.error(
      'Import failed. Check the source, database access and player ownership. No existing profiles are overwritten.',
    );
    process.exitCode = 1;
  });
module.exports = { readBackup };
