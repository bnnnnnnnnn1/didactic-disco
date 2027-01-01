# Ew Smash · Render Free

The game runs on one Render Free web service. Neon Free stores the player data. The first start creates the database tables automatically. No Render disk, separate website, paid plan or SQL setup is needed. Both free services have usage limits.

## Keep your existing Render URL

1. If you have an old server backup, read **Moving existing players** below before deploying. Keep the same Render web service and domain so returning players' browsers can find their player keys.
2. Create a Free project at [Neon](https://neon.com/). Pick a region near your Render region. In the project, choose **Connect**. Keep pooling enabled. Copy the whole PostgreSQL URL starting with `postgresql://`, including everything after the question mark.
3. Open [Render](https://dashboard.render.com/), select your web service, then open **Environment**. Set the two variables below. Use **Save only** until the new files are in the repository. The connection string is private. Paste it only into the secret value field. Leave out quotation marks and shell commands.
4. On GitHub, upload the extracted files directly into the folder that contains your current `server.js`. Replace the old files, including both package files. Keep `ew_smash.html` next to `server.js`. Commit to the branch used by Render. Keep the database URL, server data files and recovery files out of GitHub.
5. In the Render service settings, use the values below. If the commit hasn't already started a deployment, select **Manual Deploy → Deploy latest commit**.

| Environment variable | Value |
| --- | --- |
| `DATABASE_URL` | Your full private Neon connection string |
| `NODE_VERSION` | `24.24.0` |

| Render setting | Value |
| --- | --- |
| Service type | Web Service |
| Runtime | Node |
| Instance type | Free |
| Root directory | Blank if the files are in the repository root |
| Build command | `npm ci` |
| Start command | `npm start` |
| Health check path | `/health` |

Render supplies `PORT`. You can remove `DATA_DIR` and `BACKUP_DIR` from the previous instructions. Leave `PUBLIC_ORIGIN` unset unless you want to limit play to a specific domain.

## New service option

If you have no existing service, upload the extracted files to the root of a GitHub repository. Choose **New → Blueprint** in Render and connect the repo. The included `render.yaml` selects the Free plan. Enter your private Neon URL when Render prompts for `DATABASE_URL`. Confirm the service shows Free before deploying. Only one service is needed.

## Check your deployment

- Look for `PostgreSQL ready. Player saves are external.` in Render's logs. A missing or unusable database URL stops startup on Render to prevent temporary saves.
- Visit the service URL with `/health` added to the end. You should see `ok`. Open the main URL, select **Battle Pass**, then check for **Server save**. A free instance may take around a minute to wake up.
- Finish a CPU fight, claim a reward and refresh the game. Keep a private copy of **Battle Pass → Server save → Save recovery file**. The file lets you reconnect to your account on this server.
- If the game says **Disconnected**, check the logs, make sure you opened the Render HTTPS URL, and close duplicate tabs. If PostgreSQL setup fails, copy the full connection string again from Neon, check which project is selected, then save and redeploy.

## Moving existing players

A new database starts empty. Browser-only coins and gear cannot be imported as verified rewards. Changing hosts can also change which player key a browser sees. If you have no existing server data, skip this section.

Use the original server's `mail.json` for player codes and undelivered mail, or a Season 1 `ew-smash.sqlite` snapshot for player profiles, gear, pass and mail. Keep the original safe. Files already lost when a free service restarted cannot be recreated. Import before any players log in to the new service. Stop writes on the old server before taking the backup.

1. On a local computer with Node 24, extract the bundle outside your Git repository. Open a terminal there and run `npm ci`.
2. Create a private local file named `.env` with one line, `DATABASE_URL=` followed immediately by the Neon URL. Keep this file off GitHub.
3. Put the trusted backup alongside the importer and run the matching command below. Use only one source. Matching existing IDs keep their current data. Conflicting ownership cancels the transaction.
4. Check the import counts and remove the local `.env` when finished. Proceed with the Render deployment.

```sh
node --env-file=.env import-saves.js ew-smash.sqlite
```

```sh
node --env-file=.env import-saves.js mail.json
```

## Storage and limits

The backend uses PostgreSQL transactions for gear purchases, pass claims and verified match results. A short profile history in `ew_history` keeps the state before the first edit on each of the seven most recent active days. These records share the same Neon project. For independent backups, export the database periodically and keep those exports elsewhere. A player recovery file contains an access key, not the database.

Keep the Neon project and its database when updating your Render service. Deleting them removes your saves. Free hosting can sleep or restart, interrupting live matches. Committed saves survive Render restarts. Usage limits can temporarily interrupt service.

[Render Free details](https://render.com/docs/free) · [Neon connection guide](https://neon.com/docs/connect/connect-from-any-app) · [Neon plans](https://neon.com/pricing)
