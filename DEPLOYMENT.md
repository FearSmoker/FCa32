# Deploy FCa32 on Azure

Run the backend and Caddy on the Ubuntu VM. The backend serves the built frontend and API from the same origin. Keep the seven historical catalogs on the VM's persistent disk, and let systemd keep the writable game database in `/var/lib/fca32`. Redis and MongoDB are optional services for recent cup recaps. Drafts, rooms, matches, and stickers use SQLite.

## Automatic deployments from `main`

A push to `main` runs [Deploy FCa32 to Azure](.github/workflows/deploy.yml). GitHub verifies the catalogs, runs the tests, builds the frontend, and publishes the tested commit as a `deploy-<commit>` prerelease. This leaves the catalog release as a separate download. Only the publish job has a GitHub token with write access.

On an already configured Ubuntu VM, sign in as the regular user running `fca32.service`. Fetch the installer into a separate checkout so the running application directory remains intact:

```sh
git clone --depth 1 https://github.com/FearSmoker/FCa32.git ~/fca32-deploy-setup
bash ~/fca32-deploy-setup/scripts/azure/install-deployer.sh
```

The installer starts a systemd timer that checks GitHub about once a minute. The VM uses outbound HTTPS to fetch releases from the public repository. The VM’s SSH key and the existing `/etc/fca32/backend.env` stay private. The site hostname in the workflow and the deploy script is `fca32.games`.

The timer validates the archive checksum, stages the release under `~/fca32-releases`, and verifies or downloads the pinned catalogs before it switches the active release. It restarts FCa32 and verifies the commit and API health through Caddy. If the new release fails that check, the timer restores the previous release and records the failed commit so it does not keep restarting the app. GitHub checks the commit, homepage and API health again from the public internet. Application releases share the persistent SQLite database. Keep future schema changes compatible with the previous release if you want automatic rollback to keep working.

Use these commands to inspect the timer and the active release:

```sh
systemctl list-timers fca32-deploy.timer
sudo journalctl -u fca32-deploy -n 60 --no-pager
curl -fsS https://fca32.games/deployment.json
```

If you have fixed an external blocker and need to retry a commit that was rolled back, remove the failed-commit marker and start the deployment service once:

```sh
rm -f ~/fca32-releases/failed
sudo systemctl start fca32-deploy.service
```

To update the VM installer or the systemd timer itself, pull the setup checkout and rerun the installer. App deployments include source and frontend assets for the same Git commit.

## Prepare the release

Use the same Git commit for the build and server checkout. On the build machine, install dependencies and build with live same-origin API requests:

```sh
npm ci
VITE_API_BASE_URL= VITE_PREVIEW_DATA=false npm run build
```

On the VM, place `frontend/dist` in the matching FCa32 checkout. The backend imports shared configuration under `frontend/src/config`, so keep the source checkout alongside the build. From the project root on the VM, run:

```sh
npm run data:fetch
npm --prefix backend ci --omit=dev
```

`data:fetch` downloads or verifies the SQLite release pinned by `backend/db/catalog-release.json`. Use Node.js 24 or newer on both machines. For a catalog upgrade, stop FCa32 before replacing the files and see the [catalog update instructions](README.md#databases-and-saved-games).

## Store environment variables on the VM

Create the environment file directly on the VM. It belongs outside the checkout and the frontend build. An unset `FCA_MONGODB_URI` or `FCA_REDIS_URL` leaves that integration disabled. The default setup still stores recaps locally in SQLite.

```sh
sudo install -d -m 0700 /etc/fca32
sudo touch /etc/fca32/backend.env
sudo chown root:root /etc/fca32/backend.env
sudo chmod 0600 /etc/fca32/backend.env
sudoedit /etc/fca32/backend.env
```

Start with the assignments below. Add actual connection values only in the VM's file when you enable the services.

```dotenv
FCA_MONGODB_URI=
FCA_MONGODB_DB=fca32
FCA_REDIS_URL=
```

- **MongoDB Atlas.** Use the Atlas driver URI for a database user with `readWrite` access to `fca32`. Allow the VM's outbound public IP in Atlas and percent-encode reserved characters in the URI's username or password. Both the URI and database name are read by the backend. [Atlas connection setup](https://www.mongodb.com/docs/atlas/driver-connection/) · [Atlas IP access list](https://www.mongodb.com/docs/atlas/security/ip-access-list/)
- **Redis on the VM.** Install Ubuntu's `redis-server` package as a separate service if you want a recap cache. In `/etc/redis/redis.conf`, use `bind 127.0.0.1`, `protected-mode yes`, and set `requirepass` to a strong VM-only password. Enable and restart `redis-server` with systemd. Set `FCA_REDIS_URL` in the private environment file to `redis://:PASSWORD@127.0.0.1:6379`, using the configured password and percent-encoding any reserved characters. Verify with `redis-cli --askpass PING`. Keep port `6379` private. The development launcher starts its own Redis instance, while the production entry point connects to an existing one. [Redis security](https://redis.io/docs/latest/management/security/)

### Enable profiles and ratings

The account features use the existing MongoDB connection. Verify your sender domain in Resend and create a sending-only API key on the Free plan. Keep click tracking disabled for sign-in mail. Use the same site origin for the app and its API so browsers can send the sign-in cookie. [Resend sender setup](https://resend.com/docs/dashboard/domains/introduction) · [Email API](https://resend.com/docs/api-reference/emails/send-email)

```dotenv
FCA_PUBLIC_ORIGIN=https://fca32.games
FCA_RESEND_API_KEY=
FCA_RESEND_FROM="FCa32 <signin@fca32.games>"
FCA_RATINGS_ALERT_EMAIL=
FCA_ADMIN_EMAILS=
```

`FCA_RATINGS_ALERT_EMAIL` is the optional inbox for new suggestions. Set `FCA_ADMIN_EMAILS` to a comma-separated list of verified sign-in addresses that can open the private review queue. Suggestions are saved before an alert is attempted and remain queued when delivery fails.

MongoDB creates `users`, `stickers`, and `ratingSuggestions` on first use. Temporary sign-in links and sessions use the TTL-indexed `accountTokens` collection. A campaign saves to the account active when its draft starts. Guest campaigns still display their result and never become account stickers after sign-in. The server retries account sticker writes to MongoDB from its SQLite outbox.

For isolated local integration tests, run a loopback MongoDB instance and set `FCA_TEST_MONGODB_URI=mongodb://127.0.0.1:27017` when running `npm test`. The account test uses its own database and a mock Resend sender.

## Configure the service and verify it

Save the service below as `/etc/systemd/system/fca32.service`. Replace `VM_USER` with the VM account that owns the checkout. Replace `/absolute/path/to/node` with the output of `command -v node` when signed in as that account. Adjust `WorkingDirectory` if the checkout lives elsewhere.

```ini
[Unit]
Description=FCa32
After=network.target redis-server.service

[Service]
User=VM_USER
WorkingDirectory=/home/VM_USER/fca32/backend
ExecStart=/absolute/path/to/node src/app.mjs
Environment=NODE_ENV=production
Environment=HOST=127.0.0.1
Environment=PORT=8000
Environment=FCA_TRUST_PROXY_IPS=127.0.0.1
Environment=FCA_STATE_FILE=/var/lib/fca32/game.sqlite
EnvironmentFile=-/etc/fca32/backend.env
StateDirectory=fca32
StateDirectoryMode=0700
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

After writing or changing the unit, run `sudo systemctl daemon-reload` and `sudo systemctl enable --now fca32`. Use `sudo systemctl restart fca32` to load later environment or application changes. `StateDirectory` creates and protects the save directory on the persistent disk. [systemd service environment and state directories](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html)

Configure Caddy for the domain and point its reverse proxy to `127.0.0.1:8000`. With DNS pointing to the VM and TCP ports `80` and `443` open, Caddy can provision HTTPS. [Caddy reverse proxy](https://caddyserver.com/docs/quick-starts/reverse-proxy)

Check the API locally with `curl -fsS http://127.0.0.1:8000/api/v1/health`, then open the site over HTTPS. Use `sudo journalctl -u fca32 -n 50 --no-pager` to confirm optional services. Look for `Cup recaps: Redis connected.` or `Cup recaps: MongoDB connected.` when each is enabled. A readiness response confirms that the game backend has started. The per-service journal messages verify the recap integrations separately.
