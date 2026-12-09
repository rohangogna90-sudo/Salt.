# Kurosaw API (for Render)

## Deploy
1. Put this folder in a GitHub repo (the files must be at the repo root: `server.js`, `package.json`, `data/`).
2. Render -> New -> **Web Service** -> pick the repo.
3. Runtime **Node**, Build Command: `echo ok`, Start Command: `node server.js`, plan **Free**. (Or use "Blueprint" - `render.yaml` is included.)
4. After it deploys, open `https://YOUR-SERVICE.onrender.com/api/health` - you should see `{"ok":true,"anime":467}`.
5. In the website, edit `js/config.js`: `window.API_BASE='https://YOUR-SERVICE.onrender.com';` and upload the site again.

## Small changes show up by themselves
The API re-checks the catalog every 60 seconds, and the website re-checks it on every visit, so even a one-word edit appears without anyone clearing the cache.

**Easiest way to edit (no redeploy):** put `anime.json` in a GitHub repo, open the file's **Raw** button, copy that link, and add it on Render as the environment variable `DATA_URL`. From then on, edit `anime.json` on GitHub, commit, and the API updates within about a minute. If the file you save is broken (bad JSON), the API keeps serving the last good version.

Other environment variables (all optional):
- `DATA_URL` - public link to your `anime.json` (see above). Without it the API reads `data/anime.json`, which changes only when you push to GitHub and Render redeploys.
- `REFRESH_SECONDS` - how often to check for changes (default 60, minimum 10).
- `RELOAD_KEY` - a secret word. Then opening `https://YOUR-SERVICE.onrender.com/api/reload?key=YOUR_SECRET_WORD` refreshes the API instantly.
- `ALLOWED_ORIGINS` - your website address (e.g. `https://kurosaw.free.nf`) so other sites can't use your API. Default `*` = any site.

Free Render sleeps after about 15 minutes without visitors (the first request then takes about 30-50 s). The website keeps a copy of the list in the browser so returning visitors don't wait, and you can keep the API awake with a free pinger (UptimeRobot, 5-minute interval on `/api/health`).

## Updating without `DATA_URL`
Replace `data/anime.json`, commit, push. Render redeploys automatically.

## Endpoints
- `GET /api/list` - slim catalog (about 70 KB compressed instead of 1.1 MB)
- `GET /api/search?q=naruto` - search by name (also matches Japanese / alternative titles). Optional filters: `genre=Romance`, `status=Ongoing`, `type=series`, `year=2026`, and paging with `limit` (default 20, max 100) and `offset`. Example: `/api/search?q=clover&status=Ongoing&limit=10`
- `GET /api/episodes?ids=1,2` - episode links, requested only when the player opens
- `GET /api/health` (also shows when the data was last loaded)
- `GET /api/reload?key=...` (only if `RELOAD_KEY` is set)
