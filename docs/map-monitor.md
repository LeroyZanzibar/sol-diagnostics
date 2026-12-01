# Native VCOM map monitoring

Sol Diagnostics owns its monitor. `selfhost/server.mjs` creates `NativeVcomMonitor`, starts it after the authenticated production listener is installed, and aborts/drains it before closing SQLite on SIGTERM/SIGINT. It runs with every browser closed and without Hermes. `GET /api/map-monitor` reads the resulting application-owned state; requests never advance acquisition.

## Setup and storage

Use the existing **VCOM settings** to save VCOM authentication and exact system mappings. The monitor reuses `ManualVcomStore`'s encrypted server-only credential vault and the existing bounded VCOM HTTP transport. It neither creates manual-import jobs nor changes analytical mappings, telemetry, reviews, findings, equipment or site settings. One usable saved credential set can discover its accessible portfolio; identical credential sets are deduplicated within each dispatch.

Without usable credentials the app stays available. The map endpoint returns `available: false`, a safe setup message, and **all configured sites**. Missing access is not Offline. Credentials, request headers, provider response bodies, token values and filesystem paths are never returned in monitor responses or logged by the monitor.

Migration `0026_native_vcom_monitor.sql` adds five tables to the existing `sol-diagnostics.sqlite`:

- `vcom_monitor_state`: per-system effective status, actual check, evidence and attempt times.
- `vcom_monitor_inventory`: sanitized authenticated metadata and hourly refresh checkpoints.
- `vcom_monitor_links`: app-owned exact discovery identity fingerprints.
- `vcom_monitor_slots`: durably consumed site/local-hour slots (UTC instants; seven-day retention).
- `vcom_monitor_control`: fenced dispatcher lease and safe availability metadata.

Back up the **whole application database and its existing private VCOM master key** consistently using the app's established backup process. Do not copy live WAL files independently or restore only individual monitor tables. No external status files, shared mounts, Obsidian files, Hermes paths, Python process or sidecar are required. No binary/legacy Offline state is imported.

The existing independent Hermes/Telegram cron may continue unchanged. Native Sol acquisition does not pause, replace, coordinate with, or depend on it. The two systems intentionally acquire independently.

## Scheduling and acquisition policy

- Dispatch on startup and every 30 seconds, never on a browser request. Only **site-local minutes 00–09** qualify. This handles half-hour/quarter-hour timezone offsets without increasing hourly acquisition. There is no catch-up replay or public/manual force-check endpoint.
- Persist a UTC-unique local-hour claim **before any device acquisition**, including skipped slots. DST repeated hours have different claims. Interrupted work does not reacquire its slot after restart. A two-minute SQLite lease, renewed every 15 seconds, fences concurrent processes; graceful shutdown releases it. A crashed owner can delay the next dispatcher until lease expiry, never replay a missed hour.
- Refresh accessible systems and sanitized metadata at most hourly per saved credential configuration. A persisted refresh deadline prevents restart storms after discovery failures. A changed saved configuration causes fresh discovery. Incomplete/invalid/duplicate/conflicting discovery preserves known status and reports a coverage error, not a smaller healthy portfolio.
- Only explicit provider `address.country == US` after trim/case normalization is in scope. Names containing Newark or McDowell are excluded case-insensitively. The app's preexisting local-country exclusions remain gray.
- Check daylight using provider coordinates, IANA timezone and the **site-local date**, not invented defaults. Invalid metadata and night skip **before meters/inverters are requested**. Sunrise is inclusive; sunset exclusive. Native solar math is the sea-level Astral 3.2/NOAA subset, with polar elevation fallback, attributed in `selfhost/licenses/astral-LICENSE`. Golden fixtures independently calculated with Astral cover DST, date offsets, fractional zones and polar seasons. Node's millisecond boundary is the first representable instant at/after the calculated transit; no new dependency or Python runtime is installed.
- At most two site/metadata workers, with 150 ms global request-start spacing. The shared transport additionally serializes requests within an account. Each request/body has a 15-second deadline, bounded response bytes, fixed HTTPS origin, redirect refusal and sanitized errors; shutdown cancels pending requests and waits for both workers.
- Query `M_AC_P` for eligible meters, excluding names containing `651`. If no meter has positive evidence, query `P_AC` on the **first five in API order** (all if fewer). No bulk, energy, string-current, simulation or irradiance substitution.

## Generation status and timestamps

**Online/green:** any finite numeric positive AC-power observation within `[check − 30 minutes, check]`. Both endpoints are inclusive; future observations, numeric strings, booleans, nulls and nonfinite values do not count. Request windows use whole seconds because VCOM rejects fractional query timestamps. Sub-millisecond observation timestamps are compared without rounding future values into the window.

**New Offline/red:** a known, nonempty complete inverter fleet of at most five; every sampled inverter and every eligible meter must have trustworthy finite nonpositive data, including at least one fresh sample each. Inventory/acquisition errors, invalid rows and future rows prevent a new Offline determination. A five-inverter negative sample from a larger fleet is Unknown.

**Unknown/amber:** insufficient, missing, stale, partial, invalid or failed evidence. Confirmed **Offline is latched** through Unknown, night, metadata skips, provider failures and restart until a valid Online check. Outside coverage is **Not monitored/gray**. Unresolved identity is Unknown, not gray.

- `lastCheckAt`: the actual power-check window endpoint. Skips/discovery errors never advance it.
- `evidenceAt`: the positive observation time, or the oldest device's latest valid negative evidence for a conclusive Offline check (serialized at millisecond precision).
- `lastAttemptAt` / `lastAttemptStatus`: latest check/skip/error, separately from power evidence.
- `sourceUpdatedAt`: the native dispatch's availability update, **not** a claim that each site was checked.

The read-only endpoint retains its existing contract and UI: Basic authentication, `private, no-store`, safe fixed reasons and no query-selected source. All configured map sites, colors, fields, navigation and electrical models remain unchanged.

## ROC saved-status refresh

While ROC is mounted and the browser tab is visible, it reads `GET /api/map-monitor` immediately and schedules another read 15 minutes (900,000 ms) after each read settles. Returning to a visible tab prompts an immediate read. Reads use `cache: 'no-store'`, are sequential, and have a 15-second deadline covering the response body. Hiding the tab, leaving ROC, changing the site configuration, or replacing a read with manual **Refresh** cancels the old timer/request; late responses cannot overwrite newer evidence. Hidden tabs do not poll. This browser cadence is separate from the unchanged native acquisition dispatch policy above.

This only refreshes saved generation status, portfolio counters, markers and selected-site check details. It does **not** start VCOM acquisition, change the native scheduler, reload the page, recreate/recenter the map, or refetch equipment automatically. Search, region/status filters, panels and a still-visible selected site stay in place. If refreshed status excludes the selected site from the current filter, the existing clear-selection behavior applies without selecting a replacement. Manual **Refresh** remains available and retains its explicit saved-model refresh behavior.

Timeout, transport and unavailable-source errors leave previously loaded evidence intact and are shown until a subsequent response replaces them; they never fabricate Offline or advance an actual-check timestamp. The next visible automatic read can recover without a click. Source-update time is not a new acquisition/check time. Charts retain their separate no-polling behavior.

## Exact identities

Saved `vcom_site_settings.system_key` mappings win. Duplicate saved system keys fail closed for all affected map sites. For sites without a saved key, authenticated discovery may persist a link **only** when the exact case-sensitive name, explicit country and exact decimal latitude/longitude match uniquely on both sides. No fuzzy names, coordinate proximity, rounded coordinates, inferred keys or fallback to another site's saved key. Saved mapping edits immediately supersede automatic links; site fingerprint changes invalidate them. Successful complete rediscovery replaces stale automatic links.

An existing separately audited relationship that does not meet these strict automatic conditions must be saved as an explicit app mapping by the operator. Historical sidecar links are **not silently trusted/imported**. Review unresolved identities during rollout rather than guessing keys or embedding customer snapshots in source.

`selfhost/map-monitor.mjs` retains the legacy read-only file adapter for explicit library consumers/tests. The production server never instantiates it: `SOL_MAP_MONITOR_FILE` and `SOL_MAP_SITE_LINKS_FILE` cannot override native status, even when set. Legacy files may remain on disk but are neither read nor created by the native monitor.

## ROC map interaction and cartographic reference

The visible navigation/page name is **ROC**; the internal `map` view key and API paths are unchanged. ROC opens with no selected site, no selected list row/marker, and no equipment request. Select a marker or list row (mouse/touch or keyboard) to inspect its saved details. Filtering the selected site out clears selection without choosing a replacement; clearing the filter does not restore it. Site and Array model panels remain independent and never reconstruct the map or alter its camera.

Markers keep a centered 44 × 44 px transparent button at the exact saved geographic coordinate. A separate `::after` circle paints the status (16 × 16 px, 21 × 21 px selected), including hover/focus. This prevents the application shell's wide coarse-pointer `min-height:44px` rule from stretching a 16 px-wide painted button into an oval. Explicit viewport pitch/rotation alignment preserves the intended screen-space shape; MapLibre's existing automatic alignment already defaults to viewport and was **not** the measured cause.

The satellite/globe canvas overlays Esri's transparent **World Boundaries and Places** reference tiles above World Imagery. This supplies real first-order state/province boundaries and place labels, including state lines at US portfolio scale; no coordinates are synthesized and no data is vendored. Both services remain on the same continuous MapLibre globe/satellite map. Retry reloads both sources without resetting the camera.

Primary references (checked November 29, 2026):
- Service metadata: `https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer?f=pjson`
- Tile template: `https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`
- Esri description/coverage: `https://doc.arcgis.com/en/data-appliance/6.4/maps/world-boundaries-places.htm` (first-order state/province boundaries; designed for dark World Imagery).
- Marker alignment: `https://maplibre.org/maplibre-gl-js/docs/API/type-aliases/MarkerOptions/`

The live service identifies 256 px PNG32 tiles in Web Mercator, cached levels 0–23. Attribution stays visible in the map's attribution control: **Esri, HERE, Garmin, © OpenStreetMap contributors, and the GIS user community**, alongside the existing imagery attribution. The public tile endpoint requires no key/subscription in the verified requests; it is still an external Esri-hosted service, subject to its availability, coverage and terms, not a locally guaranteed/offline basemap. Reference labels/detail vary by zoom. The map/list still reports load failures and offers retry; boundary/reference requests do not acquire monitor data.

## Verification

Use Node 24; build this working copy before HTTP/full-suite tests:

```sh
npm run build
node --test tests/map*.test.mjs
node --test tests/selfhost/native-vcom-monitor.test.mjs tests/selfhost/native-vcom-http.test.mjs
npm test
```

The native HTTP test runs the actual production server/bundled authenticated route against isolated synthetic SQLite and an injected provider transport/clock. It verifies startup acquisition before any map request, durable Offline, exact identities, restart slot deduplication, **the production 30-second timer** recovering Online without browser polling, night gating, cache headers, authentication, secret redaction and clean shutdown. Pure/scheduler tests cover Astral boundary parity, DST/fractional slots, power policy, missing credentials, identity guards, API errors, latching, cancellation and leases. The legacy HTTP regression proves old file publications cannot affect native map status. No test contacts live VCOM or uses production data.
