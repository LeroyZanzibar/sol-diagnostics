# Read-only map monitor

`GET /api/map-monitor` returns the `MapMonitorResponse` contract in `app/map-contract.ts`. It is a read-only adapter over configured sites, exact VCOM identities and a local monitor export. It does **not** call VCOM, enqueue imports, run checks, schedule timers, or change the monitor, settings, credentials, analysis or telemetry.

## Deployment boundary (not activated by this change)

The external monitor continues to own hourly daylight acquisition and atomic publication. The app reads a server-owned file; production transport should be a **read-only export-directory mount**. Mount the directory rather than a single inode so publisher atomic renames become visible to the app. Do not mount credentials or the monitor's raw/run directories. No new port, scheduler, public route or reverse-proxy exception is required. This backend change does not configure a production mount or modify the live monitor.

Server environment:

| Variable | Default |
| --- | --- |
| `SOL_DATA_DIR` | `./data`, resolved from the server working directory (existing app setting) |
| `SOL_MAP_MONITOR_FILE` | `<SOL_DATA_DIR>/map-monitor/latest.json` |
| `SOL_MAP_SITE_LINKS_FILE` | `site-links.json` in the selected monitor file's directory |

For a local preview, explicitly set both file overrides to the operator-approved, read-only export and audited sidecar. No user-specific or Hermes filesystem location is embedded in application defaults. The files must be readable by the app's runtime user. Missing files are never created. Environment changes require restarting the app; subsequent **file publications do not**.

The service is registered as `mapMonitor` on the existing `globalThis[Symbol.for('sol-diagnostics.runtime')]` binding by `selfhost/server.mjs`. Existing Basic authentication and cross-origin-change restrictions remain unchanged. Responses are `private, no-store`; only GET is implemented. The handler ignores request query parameters, including purported file paths. Expected source/configuration failures return HTTP 200 with honest `available: false`, a generic error and safe site states, rather than exposing filesystem/database exception details. Without the app runtime/configuration, the response has an empty sites list and a configuration/runtime error.

## Exact identity policy

- Read **all** configured sites from `site_settings`; select only `id, name, country, latitude, longitude`.
- Select only `site_id, system_key` from `vcom_site_settings`. Credentials, discovery and provider metadata are never read.
- A valid saved explicit key wins and is returned with `identity: "saved"`. Duplicate explicit system keys fail closed for affected sites; ambiguous identities cannot acquire status or fall back to a sidecar.
- There is **no automatic name join**, fuzzy matching, coordinate proximity lookup, inferred key, or request-driven mapping.
- Optional operator-audited links use this schema (illustrative synthetic identity only):

```json
{
  "schemaVersion": 1,
  "links": [
    {
      "siteId": "synthetic-a",
      "systemKey": "TEST1",
      "siteName": "Synthetic A",
      "latitude": "33.1200",
      "longitude": "-84.5"
    }
  ]
}
```

Every link must match an existing saved site ID, the **exact case-sensitive saved name**, and exact decimal coordinate values. Strings are preferred to preserve stored precision; numeric coordinates are also accepted. Numerically equivalent decimal formatting (`33.1200` versus `33.12`) is accepted, but no rounding or tolerance is used. Even coordinate changes that JavaScript floating-point conversion would collapse invalidate the link. Coordinates must be bounded, finite decimal values, not blank or null.

Duplicate sidecar site IDs or system keys, stale/unknown sites, invalid values, changes to name/coordinates, conflicts with explicit keys, or reuse of another site's explicit key reject the **entire sidecar**. Saved valid keys remain usable. A sidecar failure is reported in the response `error`; `available` still describes the monitor export, not link completeness. An absent optional sidecar is normal. A verified link returns `identity: "verified_link"`; otherwise identity is `"unresolved"`, system key is null, and an eligible site is **Unknown**, with the reason `No verified monitor identity is configured.` Unresolved identity is never a reason to paint an eligible site gray.

## Coverage and monitor semantics

Configured non-US sites and names containing Newark or McDowell (case-insensitive) are outside current coverage and remain `not_monitored`/gray, even if the export is unavailable. Empty country alone does not establish a geographic exclusion. US/USA/United States/United States of America are recognized as US. A verified source record explicitly reporting `coverage: false` is also gray. An absent source key is Unknown, not Offline or gray.

Only monitor **schema version 3** is accepted. Required response-relevant fields are validated for object/type/status/timestamp correctness. Coverage must agree with `effective_status` (`not_monitored` only when coverage is false). Supported latest-attempt values are `online`, `offline`, `unknown`, `not_monitored`, `skipped_night`, `skipped_unknown_daylight_metadata`, `skipped`, `error`, or null. The unknown-daylight literal means acquisition was skipped because daylight metadata was insufficient; it is not an effective status. Only these exact attempt enums are accepted, not arbitrary `skipped_` prefixes. Times are real timezone-qualified ISO calendar instants or null; strings are returned unchanged, including fractional precision and original timezone offsets. Unsupported versions, malformed JSON/UTF-8, nonregular/oversized files, invalid required values or read failures make the source unavailable.

- `status` uses upstream `effective_status` **verbatim**. Online means upstream observed generation; no thresholds are recomputed here. Effective Offline remains Offline when a later attempt is unknown, failed, skipped at night or skipped for unknown daylight metadata.
- `lastCheckAt` is exactly `last_check_at`: the actual check timestamp.
- `evidenceAt` is exactly `status_evidence_at`: the generation/non-generation evidence timestamp, which may predate a check.
- `lastAttemptAt` and `lastAttemptStatus` are exactly the latest-attempt fields. Neither an overnight skip nor `skipped_unknown_daylight_metadata` becomes a new check or new evidence; existing check/evidence timestamps (including nulls) remain unchanged.
- `sourceUpdatedAt` is the export's `last_attempt_at`, falling back to `as_of` only when the former is null. This is the source publication/attempt timestamp, **not** a new check or evidence time for any site.
- Older/legacy positive evidence is retained with its original timestamps. No current request time is substituted. The UI must show these times rather than imply that an old status was just checked.

Known geographic exclusions return no check/evidence timestamps, since those are not current covered sites. All other eligible sites become Unknown with null check/evidence/attempt timestamps when the export is unavailable. No last-good cache masks a failed read. Source missing/error never creates new Offline evidence.

Each request rereads both files; manual refresh sees the next hourly atomic publication. Each file is opened once and read from one descriptor, limited to **2 MiB** for the monitor and **1 MiB** for links, with a regular-file check and a maximum of 10,000 sites/links. Reads reject a size/mtime/ctime change during the read. Nonblocking opens avoid hanging on special files such as FIFOs. The two files are independent publications; identity links are validated against one synchronous configuration snapshot on every request. Operators should publish complete files via temporary-file-plus-rename, never in-place writes.

Responses are allowlisted: only contract fields, verified exact identity and locally generated reasons are returned. The raw export, names/metadata from VCOM, run paths, arbitrary upstream diagnostics, credentials and source filesystem paths are not included.

## Verification

With supported Node 24:

```sh
node --test tests/map-monitor*.test.mjs tests/selfhost/map-monitor.test.mjs
# After the parent/release owner builds the integrated current candidate:
node --test tests/selfhost/map-monitor-http.test.mjs
```

The focused suite covers exact/saved/ambiguous identities, stale and conflicting sidecars, no name joining, precision-safe coordinate checks, coverage, sticky Offline, original evidence/check/attempt timestamps, invalid/missing/bounded files, atomic refresh, sanitization, route cache policy and SQLite/source nonmutation. HTTP coverage uses the real production server with synthetic isolated data; it verifies Basic authentication, unchanged origin checks, GET-only routing, restart, atomic refresh, missing-source behavior and no provider calls. It requires current production build output and must not be mistaken for a production deployment check.
