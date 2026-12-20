# 🌊 AquaSight — AI-Based Urban Flood Hazard Mapping & Real-Time Alerts

**Report → Verify → Map → Alert** for one ward / campus / community.
Residents upload a flood photo + location; AI verifies it; verified reports appear on a live map, merge into hotspots,
get a hazard score, and trigger website alerts (and optionally Telegram).

## Quick start (5 minutes)

**Windows (Command Prompt)**
```cmd
npm ci
copy .env.example .env
npm run dev
```

**macOS / Linux**
```bash
npm ci
cp .env.example .env
npm run dev
```

Set a unique `ADMIN_USERNAME` and strong `ADMIN_PASSWORD` in `.env`; admin access stays disabled until both are set. Optional integrations can be configured with the variables in `.env.example`. Never commit `.env` or paste secrets into source code.

## Deploy to Render

This repository includes a Render Blueprint in `render.yaml`. In Render, choose **New → Blueprint**, connect this
GitHub repository, and deploy the Blueprint from the `main` branch. It creates a Docker web service using:

* The root `Dockerfile` includes the Python/TensorFlow MobileNetV2 worker and model. The Free Blueprint sets `AQUASIGHT_BACKEND=none`, so reports go to administrator review without loading TensorFlow at runtime.
* Health check: `/api/config`

The Blueprint sets `ADMIN_USERNAME=admin` and generates a unique `ADMIN_PASSWORD`. Find the generated password in
the service's Environment settings; change it there if needed. Render supplies `PORT` automatically. Do not add
`.env` to GitHub or copy its contents into source files. Configure optional Telegram, CARTO, LocationIQ, Mapillary, or email
credentials as Render environment variables only.

**Important prototype limitation:** reports and uploaded photos are currently kept in process memory, not a database
or object store. They are lost whenever the service restarts, redeploys, or spins down. Render's Free web services
spin down after inactivity, so use this setup for demos only. The Free Blueprint uses manual review rather than loading
TensorFlow. Automatic model inference needs a paid, higher-memory deployment with the model dependencies installed.
Durable production deployment requires adding persistent
database and photo storage first. AquaSight is not an official emergency-warning service.

For local development with MobileNetV2, install Python 3 and run `python -m pip install -r requirements-model.txt`;
set `AQUASIGHT_PYTHON` if the Python executable is not on your PATH. Render's Free Blueprint disables automatic
classification for memory stability. To enable automatic classification on a paid, higher-memory deployment, set
`AQUASIGHT_BACKEND=keras`; the Docker image includes the model worker dependencies and model file.
Reports can still be reviewed and verified by an administrator.

## The interface — "Deep Ocean Intelligence"

The UI implements the Stitch design export (`docs/design/aquasight_design_system.md`): dark marine surfaces
(`#071827 → #0B2538 → #102F43`), teal/cyan accents, Manrope / Inter / JetBrains Mono type, 1 px structural borders, a fixed
256 px sidebar with a top status bar, and risk colours (red / amber / green) used **only** for severity, hazard scores and alerts.
Tokens live in `app/theme.css`, components in `app/ui.py`, icons in `app/icons.py`. Pages are bookmarkable (`?page=map`, `alerts`, …).
The interface includes restrained rain/water motion and honors the device's reduced-motion preference.

Design decisions worth knowing:
* Controls that would do nothing are not drawn (e.g. the mock-up's search box and sample-photo button).
* The mock-up's Mumbai sample data is replaced with live data; empty states show `—` or "Awaiting…" instead of invented numbers,
  and a **DEMO DATA** tag appears whenever demonstration reports are present.
* Alert thresholds follow *your design document* (High ≥ 7, Moderate 4–6.9), not the mock-up's 7.5 / 4.5.

## Making the AI work

The current TypeScript app combines the included MobileNetV2 model with Hydro-Vision when the
TensorFlow model can be loaded. Matching predictions use the mean flood probability; disagreement
is routed to manual review. If Python/TensorFlow or the model is unavailable, Hydro-Vision remains
active as a fallback. Set `AQUASIGHT_BACKEND=none` to disable automatic classification and route
reports to manual review. Python 3, TensorFlow, NumPy, and Pillow are required for MobileNetV2.

| | Lightweight model | MobileNetV2 model |
|---|---|---|
| Train | `python ai_model/train_lite.py` | `python ai_model/train_model.py` |
| Needs | nothing extra, any laptop CPU, ~1 min | Python 3, TensorFlow and Pillow (`requirements-model.txt`); GPU/Colab recommended for training |
| How | OpenCV colour/texture/edge features + calibrated scikit-learn classifier | transfer learning + fine-tuning |
| Expect | decent baseline, weaker on hard negatives | best accuracy once you have 300+ images/class |

1. Collect photos into `dataset/flood` and `dataset/non_flood` (see `dataset/README.md`; **include puddles and wet roads as non-flood**).
2. `python ai_model/prepare_dataset.py --quarantine-duplicates` — finds corrupt files, duplicates and mislabelled images.
3. Train. You get a 70/15/15 split, calibrated probabilities, and a held-out **test report** (accuracy, precision, recall, F1, false-alert rate)
   which is also shown in the Admin page. Targets from your design doc: ≥ 80% on the first four.
4. Test a single photo: `python ai_model/predict_image.py photo.jpg`.

`python tools/make_synthetic_dataset.py` generates cartoon images **only to smoke-test the code**; never train your real model on them.

## What happens when someone submits a report

1. Photo is validated, re-encoded (GPS/EXIF removed from the stored copy) and fingerprinted.
2. Safety flags: far outside the pilot area · photo older than 24 h (EXIF) · same photo as an earlier report.
3. AI → `Flood ≥ 70%` Verified · `50–69%` Needs Review · confident `Non-Flood` Rejected · any flag blocks auto-verify.
4. Rainfall: live from Open-Meteo, or the user's manual choice when offline.
5. Verified reports ≤ 100 m and ≤ 60 min apart chain into a **hotspot**.
6. **Hazard score** = 0.4 × severity + 0.3 × report count + 0.3 × rainfall (each 2/5/8) → 0–3.9 Low 🟢 · 4–6.9 Moderate 🟡 · 7–10 High 🔴.
7. **High alert** if score ≥ 7 *or* 3+ High-severity reports within an hour. Alerts expire 6 h after the newest report.
8. High alerts are sent to Telegram once per hotspot (if configured).

## Pages

* **Overview** – live risk banner, 5 KPIs, ranked hotspots, hourly chart, latest verified reports, system status & thresholds
* **Report Flood** – photo (EXIF GPS auto-fill) · map/GPS location · severity and rainfall · optional administrator-reviewed department correction request
* **Live Flood Map** – dark GIS base map, numbered hotspot clusters, photo popups, hotspot circles, heatmap, time filter, needs-review layer; “Locate on map” from any alert. Active hotspots show a no-rain caveat only when live weather reports under 0.1 mm.
* **Alerts & Warnings** – 2-column alert cards with score bar, trigger reason, recommended action, evidence photos, and the same conditional live-weather caveat
* **Admin Panel** (password) – A. review queue (approve / reject / merge duplicate / set rainfall / delete) · B. filterable table + CSV · C. model metrics, Telegram test, demo & hotspot controls · D. correction email review and authority email history

The sidebar links to the AquaSight Telegram channel for city updates. Citizens can optionally request that a correction
email be sent with their flood report. The request is stored for administrator review and is never sent on submission;
the report must be verified, and an authenticated administrator must approve and explicitly send it. The PDF includes
the report photo, coordinates/landmark, local submission time and description. The recipient defaults to
`kempking579@gmail.com` and can be changed with `CORRECTION_DEPARTMENT_EMAIL`.

Public visitors can browse and submit reports without an account. The admin panel shows only sign-in until the configured
administrator credentials are verified; administrative review, email and operations controls are not rendered to public sessions.

## Configuration (`.env`)

See `.env.example`. Set `CARTO_API_KEY` for the Dark Ocean GIS and Light map layers; the key is sent as `?key=...` on every CARTO tile URL. The Street map layer uses OpenStreetMap and does not need a CARTO key. Keep the CARTO and OpenStreetMap attribution visible. Telegram: create a bot with @BotFather, add it to a group, put the token and chat id in `.env`.

Photo verification requires original gallery images with EXIF GPS and capture time, within 50 m of the submitter's live GPS and taken in the last 15 minutes. Live camera captures are stamped with device coordinates, address, time and compass heading when the browser provides it. Set `LOCATIONIQ_API_KEY` for reverse-geocoded addresses and the optional static map thumbnail on photo stamps; when it is missing or unavailable, OpenStreetMap Nominatim supplies addresses and the photo stamp keeps its coordinate badge without a map. LocationIQ offers a free tier without requiring a credit card. The admin review map uses free OpenStreetMap street tiles and Esri World Imagery satellite tiles. Optionally set `MAPILLARY_ACCESS_TOKEN` to show nearby Mapillary street-level imagery; without it or nearby coverage, the interactive satellite map remains available. The admin panel also links out to Google Street View without an API key.

Verification thresholds and photo limits live in `server/config.ts`.
Never commit `.env` (it is in `.gitignore`).

## Tests

```bash
python -X utf8 -m unittest discover -s tests -v
```
The suite covers hazard maths, hotspot grouping, alert rules, status decisions, rainfall parsing, EXIF/privacy, duplicate photos,
Telegram de-duplication (and token-leak protection), database migrations, report submission, admin-reviewed correction email
requests, PDF/photo attachments, lite-model train→predict label orientation, and stubbed page-rendering and HTML-escaping checks.
These tests use a fake Streamlit, so they cannot judge appearance — open the app for that.

## What changed from v1 (bugs fixed)

| # | v1 problem | Fix |
|---|---|---|
| 1 | Training multiplied 0–255 pixels by 255 again; prediction did not | Scaling happens once, inside the model |
| 2 | Flood trained as class 0 but output read as P(Flood): predictions inverted | Flood = 1 explicitly; legacy label files are handled |
| 3 | Rainfall read the last 3 *forecast* hours of the day | Picks the current hour from Open-Meteo's timestamps |
| 4 | "3+ High reports in an hour" rule missing | Implemented (also fires with no rainfall data) |
| 5 | No Moderate (yellow) warnings | Added, with its own banners and cards |
| 6 | Telegram never called, `alert_sent` never set | Wired in, once per hotspot, token never logged |
| 7 | Hotspot IDs renumbered on every refresh | Stable ID = smallest report id in the group |
| 8 | No offline rainfall option | Manual rainfall on report form and in Admin |
| + | Train/test split via batch take/skip could leak | File-level stratified 70/15/15 split |
| + | Map popups showed a file path | Photo thumbnails in popups, gray pins for Needs Review |
| + | "Mark duplicate" only changed a label | Merges into the target's hotspot without inflating its score |
| + | Alerts never expired | Expire 6 h after the newest report |
| + | Model reloaded on every prediction | Cached |
| + | Every query re-ran schema setup and committed (risk of “database is locked”) | Schema set up once, WAL mode |
| + | Inline fonts had no fallback (serif text when offline) | Every font stack has a generic fallback |
| + | Admin view rendered citizen text as Markdown (could embed remote images) | All citizen text is HTML-escaped |
| + | Admin tab labels with live counts reset the selected tab after each action | Static tab labels |

## Known limitations (be upfront about these in your report)

* Citizen reports can be wrong or malicious; the admin queue, photo checks and confidence rules reduce — not remove — that risk.
* The AI is only as good as your dataset; report test metrics from *your* held-out photos, not from the demo.
* SQLite and a shared admin password are fine for a prototype, not for production.
* AquaSight is not an official warning system.
"# AquaSight-"
