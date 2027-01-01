'use strict';
const { backup, DatabaseSync } = require('node:sqlite');
const fs = require('node:fs'),
  path = require('node:path');
const data = process.env.DATA_DIR || __dirname;
async function snapshot(db, dir, keep = 7) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, 'ew-' + Date.now() + '.sqlite'),
    tmp = file + '.partial';
  await backup(db, tmp);
  const test = new DatabaseSync(tmp);
  try {
    // Make only the offline copy portable as a single file. The live database stays in WAL mode.
    test.exec('PRAGMA journal_mode=DELETE');
    if (test.prepare('PRAGMA quick_check').get().quick_check !== 'ok')
      throw Error('Snapshot check failed');
  } finally {
    test.close();
  }
  fs.renameSync(tmp, file);
  if (keep > 0)
    for (const old of fs
      .readdirSync(dir)
      .filter((n) => /^ew-\d{13}\.sqlite$/.test(n))
      .sort()
      .reverse()
      .slice(keep))
      fs.unlinkSync(path.join(dir, old));
  return file;
}
if (require.main === module) {
  process.umask(0o077);
  const db = new DatabaseSync(path.join(data, 'ew-smash.sqlite'), { readOnly: true });
  snapshot(db, process.env.BACKUP_DIR || path.join(data, 'backups'), 0)
    .then(console.log)
    .catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    })
    .finally(() => db.close());
}
module.exports = { snapshot };
