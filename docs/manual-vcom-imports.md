# Manual VCOM imports

Performance data supports manual VCOM downloads alongside CSV uploads. There is no scheduled refresh or automatic analysis in this version. Downloading creates a preview; **Apply import** is the separate action that changes saved readings.

## Connect a site

1. Select the Sol Diagnostics site and open **Performance data → API setup**.
2. Enter the exact VCOM system key and the credentials for that system. Both modes require the VCOM API key: either a supplied bearer access token, or username/password authentication (deprecated by the provider). This version does not implement interactive OAuth or automatically refresh an expired supplied token.
3. Save, then use **Test saved connection**. The button and status indicate that the test is running until discovery and saved-state verification finish. Discovery reads system and device metadata; it does not import telemetry. Connection failure is not a successful empty inventory.
4. In **Field mapping**, include or explicitly exclude each source: simulation expected production, combined irradiance, inverter energy and each meter's separate export/import readings. Included destinations are suggested using the same equipment-name/ID/alias/channel matcher as CSV mapping, constrained to compatible equipment types. Review the confidence and reason; tied or unmatched sources need a choice. Saved/manual choices and exclusions are preserved. Simulation has the fixed site-level destination. Map both directions from one VCOM device to the same revenue meter. Exported energy (`M_E_INT_EXP`) uses the existing **Energy** channel; imported energy (`M_E_INT_IMP`) uses a separate numeric **Imported energy** channel. Imported readings are not netted against export or used to fill export gaps. Older **Other** readings are not relabeled. Meters whose names contain `651` remain excluded by the established workflow.

   At multi-meter sites, each included meter direction requires an exact match between the discovered VCOM device ID and the destination's **Equipment ID / SCADA tag**, unique among revenue meters. Names and aliases do not prove a match. After a replacement, update the mapping (refresh discovery if needed) or exclude the old device before downloading. Only included exports from verified devices qualify as that branch's export; saved imports and receipts are not rewritten.
5. If combined irradiance is included, choose an eligible POA sensor as an optional fallback, or explicitly leave fallback disabled. Satellite irradiance remains authoritative whenever it is numeric, including zero. The selected POA source is a fallback input, not another independently mapped analytical irradiance series. Excluding combined irradiance clears/disables its POA fallback.
6. **Save mappings** confirms the included destinations and exclusions. Unsupported included sources, missing destinations or duplicate canonical destinations prevent readiness; correct or exclude these sources before downloading. You can save a configuration with every field excluded, but cannot download until at least one field is included.

Saved credentials are never returned to the browser. Fixed-width dots in the API key, username, password or bearer-token controls indicate saved values for the current saved authentication mode; they do not reveal the values or their length and are not submitted as credentials. Leave them unchanged to preserve the saved connection. To replace credentials or change authentication mode, enter the complete new credential set. Do not enter secrets in issue reports, screenshots or repository files.

An exclusion affects future imports only; it never deletes readings already stored for that field. Excluded sources do not create staged/canonical readings or completeness records. Dedicated requests are skipped when their source is excluded. The upstream inverter bulk response can still contain other devices, but excluded devices are ignored during import. Exclusions survive reload and metadata discovery. Saving changed mappings invalidates older unfinished jobs/previews, so review the new configuration before starting another download.

## Download and review

On **Data**, choose inclusive site-local From/Through dates, then **Download range**. Each request is limited to one calendar year; that limit never trims stored history. A January–December request can include leap day. Unsupported time grids and future dates are rejected rather than silently changed.

The server owns the job. Closing the tab does not cancel a submitted download, and already downloaded responses are retained for restart/retry. **Activity** shows progress, failures and available retry/cancel actions. Rate limiting may postpone the next request. Changing site configuration or saved data can invalidate a pending preview; obtain a new preview instead of reusing an old approval.

The review shows new and overlapping readings, including identical overlaps and blank corrections. Any overlap requires explicit acceptance. Canceling a download/preview never applies readings. After an uncertain Apply response, the app checks the exact job and stage receipt before reporting the result; do not submit a fresh download merely to retry an unknown Apply outcome.

Apply updates only supplied matching timestamp/channel values. Existing history and unrelated channels are retained. Blank/null corrections do not erase existing numeric values; newly absent readings can remain explicit nulls. API and CSV mappings for the same equipment/measurement use the same canonical identity rather than creating duplicate vendor channels.

## What the hourly data means

- Simulation expected values use the established five-minute `/12` conversion only when the response supplies five-minute cadence evidence. A partial hour retains its unscaled partial sum and is flagged in the import's completeness evidence; it is not extrapolated to a complete hour. Entirely missing hours remain blank.
- Meter and inverter interval energy is normalized using supported source units and aggregation metadata. Inverter values are **not** divided by 12.
- Satellite/selected-POA irradiance retains numeric zero and negative source values. POA fills only missing satellite values. Unfilled gaps remain blank.
- UTC interval-start instants identify saved hours. Fall-back hours therefore remain distinct even when their local clock labels repeat. The display uses the site's timezone.
- Original source responses and per-hour completeness/source evidence are retained. Simulation and satellite interpretation is a versioned convention inherited from the established export workflow, not a claim that those API endpoints expose live unit metadata.

The review describes **this import's** completeness, not a certification that all stored historical data is gap-free. Imports do not rerun or rewrite saved analyses. Run analysis explicitly when you are ready to assess the updated data.

## CSV uploads and export

The existing CSV mapping, validation and approval flow remains available. Moving between workspace tabs keeps its pending file/preview mounted; changing sites isolates API credentials, mappings and approval drafts.

**Export CSV** downloads all applied canonical channels at one pinned data revision, with UTC timestamps and blank null values. Formula-like textual fields receive a leading apostrophe for spreadsheet safety; numeric negative readings are unchanged. This is a canonical long-format export, not a reconstruction of the original vendor file. When importing it again, review equipment and measurement mappings normally.

## Backup and operational boundary

Back up the **entire application data directory**, including the independent private VCOM credential key, shared SQLite database, per-site performance databases and source objects. The application refuses to decrypt credentials when the retained key is missing or mismatched. A database-only backup is insufficient for encrypted connections.

Use one application instance per data volume. Retry activity drains only explicitly submitted jobs; saving settings, testing the connection and visiting tabs do not schedule downloads. A source pull request is not an installed-app update; deployment and migration require the normal backup and approval process.
