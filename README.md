# Ew Smash Overdrive · Neon Rush

**Hosting on Render Free?** Open [START_HERE.md](START_HERE.md) for the Neon setup and optional import.

This folder contains the complete Season 01 game and its matching backend. The music and artwork are embedded in `ew_smash.html`. Keep the game, server, referee and JSON files together.

## Play locally

1. Extract the whole archive. Install Node.js 24 or newer with npm. The new backend uses the SQLite library built into Node.js.
2. On Windows, double-click **Start_Ew_Smash.cmd**. On other systems, open a terminal in this folder and run the commands below. The first install needs internet access.
3. Open [http://localhost:3000](http://localhost:3000) and choose **Battle Pass** beside Inventory. Keep the terminal running. Press Ctrl+C there to stop the game.

```sh
npm ci
npm start
```

For a second player on the same computer, use a separate browser profile. Select **Online** in each window and enter player names. The guest readies up and the host starts the round. Both players need the same game server.

Opening the HTML file directly gives you standalone play with a separate browser save. Hosted play uses a fresh verified inventory with 800 starting coins. Older local balances and purchases stay local. A disconnected hosted game can run practice rounds.

## Earn and claim rewards

Season 01 has 12 free tiers, one every 100 XP. Finish a CPU fight or online duel to earn 100 XP and 50 coins for a win, or 60 XP and 20 coins for a loss. The first eligible fight each UTC day grants another 40 XP. Eligible fights also drop a random unowned item while the regular loot pool has items left.

Stay active and attack. At least one hit must land in the match. Training, same-keyboard versus, abandoned rounds and unverified replays give no server rewards. Two-player local mode is still available via **2P**.

Select **Claim** on each unlocked tier. If you already own the item, you get its shop price in coins. Equip new gear in **Inventory**. Relics work in CPU fights and are disabled for online duels. The pass has no automatic expiry or paid tier.

## Player recovery

Open **Battle Pass → Server save → Save recovery file**. Store that JSON privately. Anyone who has it can use your account. Your public friend code alone cannot recover a save.

To move devices, close the old game, open the same server address in the new browser and choose **Battle Pass → Server save → Restore account**. Export the current account first if you want to keep using it. The server verifies the key before the switch. Losing both the browser key and the recovery file prevents normal recovery.

Coins, items, two gear sets, favorites, name, fighter, up to 64 friends, match totals, season progress and reward claims are stored on the server. Read message history and pending outgoing mail stay in the browser. Undelivered messages expire after 90 days. Each mailbox holds the most recent 200 records, including delivery receipts.

## Storage modes

On Render, set `DATABASE_URL` to a PostgreSQL database. The server creates its tables automatically and stores player profiles and inboxes outside Render. See [START_HERE.md](START_HERE.md) for setup and data migration.

On a local computer, leaving `DATABASE_URL` unset selects SQLite. Set `DATA_DIR` to choose the local database directory, which defaults to the game folder. The local mode imports legacy mail.json on its first launch. Run `npm run backup` for a local SQLite snapshot. This local backup command only handles SQLite. Use a PostgreSQL export for the external database.

### Match verification and testing

The referee simulates the game from a server seed and ordered inputs. It checks timing, button masks, party roles, match boundaries and CPU replay state. The server calculates results, controls shop prices and ownership, and grants each match and tier reward once. Simulation stops at 108,000 frames (about 30 minutes). Online stalls time out and CPU sessions expire after ten minutes without inputs.

The checks cannot establish whether a human or a macro generated valid inputs, prevent collusion, protect a stolen recovery key, or protect standalone saves. No device scanner or automatic permanent ban is included.

Run `npm test` to test using temporary data and a local socket. Keep `referee.js` synchronized with combat changes to the HTML. The browser embeds a copy of `season.json` so the pass also works offline. Deploy changes to both copies together.

The PostgreSQL tests require a separate disposable database via `TEST_DATABASE_URL`. They add test records. Keep this variable unset on your deployed service.
