# Running ShopHelper

[Project overview](../README.md) · [中文操作指南](operations.zh-CN.md)

Run commands at the repository root with Node.js 24. The [public demo](https://kyshophelper-demo.netlify.app/?lang=en) runs in the browser with sample orders. Use Reset to restore the samples. Keep staff credentials private.

## Publish the judge demo

After `npm ci`, run `node scripts/stage-demo.cjs <fresh-directory-outside-repo>`. In that directory run `npm ci --ignore-scripts`, then `netlify deploy --site kyshophelper-demo --no-build`. Check the preview and repeat with `--prod`. The staged configuration publishes only `public/` and the isolated scan function. Never deploy the shop configuration to this site.

On-device OCR needs no key. The demo serves [Tesseract.js](https://github.com/naptha/tesseract.js) and its [English and Simplified Chinese models](https://github.com/naptha/tessdata) locally. For a static-only build use `node scripts/build-demo.cjs <empty-directory>`.

For optional Gemini, use a **separate unbilled Google project**. Set `DEMO_GEMINI_API_KEY` as a server secret and `DEMO_GEMINI_FREE_TIER_CONFIRMED=true` on the demo site and redeploy. Never copy the shop environment. GET `/api/scan` reports configuration only. Test a fictional order with consent to verify the provider. Netlify Blobs holds quota markers, including a daily keyed client identifier. Limits are three attempts per minute, twenty per Pacific day and six per client per Pacific day. The function does not store images or results.

With Chrome and Playwright installed, run `node scripts/verify-demo.cjs https://kyshophelper-demo.netlify.app/` to check anonymous access, picking, warnings, PDFs and reset in a fresh browser. Use `node scripts/capture-delivery.cjs` to regenerate the README samples from fictional orders.

## Choose the right book

| Mode | Access | Where changes go |
| --- | --- | --- |
| Local trial | `npm ci`, then `npm start` and open [port 4173](http://127.0.0.1:4173/?lang=en) | Local catalog and SQLite orders under `.private/`. No live document numbers. |
| Live book on a development machine | Configure the existing shop backend and set `KYSHOP_LIVE_PORT=4174`. Open [port 4174](http://127.0.0.1:4174/?lang=en) and sign in. | Shared shop orders, prices, picking tasks and official documents. |
| Hosted shop | Sign in through the deployed HTTPS site. | The same live ledger as the configured backend. |

Keep test orders in the trial book. A fresh trial has an empty catalog. Add a zone, restaurant and product in Settings before entering an order. Two browser tabs can share a trial book on one machine. A phone opening its own loopback address cannot reach that machine.

With Chrome installed and Playwright resolvable by Node, run `node scripts/verify-dates.cjs` to exercise the calendar and multi-day preview against synthetic orders. Add `--screenshots` to regenerate the three mobile screenshots.

## Optional order recognition

The local text parser and manual entry work without credentials. For assisted extraction, configure `GEMINI_API_KEY` on the server. Set `GEMINI_FREE_TIER_CONFIRMED=true` only after checking that billing is disabled for the Google project. Restart the local service after changing `.env.local`.

The supported model is `gemini-3.1-flash-lite`. The default request limits are 3 per minute and 20 per Pacific calendar day. The optional settings are `GEMINI_MODEL`, `GEMINI_MAX_RPM` and `GEMINI_MAX_RPD`.

Use redacted examples. The app asks permission before sending unresolved text or a prepared photo to Gemini. It accepts PNG, JPEG and WebP images up to 5 MiB. Review ambiguous rows against the source. If a request fails, staff can continue manually.

The live service creates a private `ky2_scan_attempts` table on first use and shares quota reservations across function instances. This edition counts calls recorded by the earlier app. The earlier app does not count the new table, so monitor combined usage if both run.

## Live backend

Live mode expects an existing [ShopHelper-compatible schema and accounts](https://github.com/Jxjx426/shopHelper/tree/d62d3edcb25d0214838a8e5b36cab1e3d51cb85c), including the private PostgreSQL tables, number sequence and private storage bucket. A blank Supabase project needs that setup first. Use separate staff accounts so changes can be attributed to the right person.

| Server setting | Purpose |
| --- | --- |
| `DATABASE_URL` | Private PostgreSQL connection string |
| `SHOP_DB_CA_FILE` | Certificate path for the database. Verify that `assets/supabase-ca.crt` matches your project. |
| `SUPABASE_URL` | Project endpoint |
| `SUPABASE_SERVICE_ROLE_KEY` | Server access to the private document archive |
| `SUPABASE_STORAGE_BUCKET` | Private bucket name, default `shop-private` |

## Netlify

[The build configuration](../netlify.toml) prepares Linux image libraries, copies public assets into `dist/` and packages the [API function](../netlify/functions/shop.mjs) with the PDF font and database certificate. Confirm the selected site and account before publishing. Never publish the repository root, private backups or the environment file.

This shop uses **per-deploy runtime variables**. Supply them again on each deployment. Pass the database URL, Storage service key and Gemini key through the CLI’s `--secret-env` option. Pass the other required runtime settings through `--env`. Inject values from a protected environment without exposing them in logs, process listings or shell history. The app does not require the Supabase JWT signing secret.

After deployment, check the login page from a signed-out phone. Verify that anonymous requests to `/api/orders` return 401. A Netlify team login appearing before the shop login means site visibility also restricts access. Test finalization in an isolated shop or with an approved real order because it consumes a number and locks the order.

## Local backup and recovery

Open each order-entry browser once to sync confirmed orders. Pause writes and choose a new backup directory.

```sh
node backup.cjs backup .private .private/backup-example
node backup.cjs restore .private/backup-example .private/restored-example
```

Set `KYSHOP_DATA_DIR` to the restored directory, restart and inspect it in a fresh browser profile. This backup covers the local catalog and saved trial orders. Browser drafts, photos, credentials and certificates need separate handling. Use the existing shop backup procedure for the live database and document archive.

## Verification

Run `npm test` for parsing, review, pricing, permissions, PDFs and recovery. With Chrome and Playwright, run `node scripts/capture-delivery.cjs` to regenerate the two sample PDFs and viewer screenshots. It renders a fictional numbered order locally and checks both downloads byte for byte.

For integration tests, follow the dependency notes in each script and use isolated fixtures. Build with `node scripts/build-site.cjs` first.

- [Four browsers](../scripts/verify-four-clients.cjs) checks simultaneous picking, stale edits, the 20% warning and identical finalized PDFs. Add `--netlify` to alternate between two local function instances.
- [Cloud scans](../scripts/verify-cloud-scans.cjs) checks shared quotas and retries.

## Project history and credits

The [pre-event ShopHelper prototype](https://github.com/Jxjx426/shopHelper/tree/d62d3edcb25d0214838a8e5b36cab1e3d51cb85c) supplied the shop workflow, extraction prompt, parsing and review rules, database layout, pricing and document conventions. During build week I developed the bilingual paper-style interface, connected it to the existing ledger, added quantity checks and tested four browser sessions. See the [commit history](https://github.com/Jxjx426/KYShopHelper/commits/main/).

OpenAI Codex assisted development and testing. Google Gemini provides optional extraction. PDFs embed [Noto Sans CJK under the SIL Open Font License](../assets/pdf-fonts/README.md).
