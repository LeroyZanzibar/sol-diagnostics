# Changelog

## 2026.12.04.1 — published December 4, 2026

Published source `c298ac59521c70d06bbebe4bcc84f46bb253961b` as `v2026.12.04.1`. Exact-head PR run `47380808124`, merged-main run `47383467840`, and tag run `47384878929` passed production build/tests and native AMD64/ARM64 hardened persistence validation. Tag publication and full anonymous architecture downloads passed; independent registry readback verified source/version labels and index `sha256:88e8a0b7be9c3975f471e856d80bb6ff4016f76ea3ee509ba22aa4aac2cd1d4b`. All 462 source-archive files match the tagged source, and both public release assets were anonymously downloaded and byte-verified. This documentation does not move the tag or replace images; installed-app deployment is a separate backed-up operation.

- Show known loss subtotals in mixed known/unknown summary groups, labeled Partial with the number of unknown-loss findings. Keep all-unknown groups Unknown and preserve explicit known zero values.
- Use the displayed known subtotal for summary sorting and filtering. Export the same numeric subtotal with separate loss-coverage and unknown-count columns; retain individual unknown losses as Unknown.
- Presentation only: no detector, expected-production allocation, capacity validation, interval-loss calculation, database, saved-analysis or review changes. No reanalysis or data migration is required.

## 2026.12.03.1 — published December 3, 2026

Published source `018f641dc0a204ae670a3ea465ab9a85726ecf51` as `v2026.12.03.1`. Exact-head PR run `47206904788`, merged-main run `47208427668`, and tag run `47210127361` passed production build/tests and native AMD64/ARM64 hardened startup, authentication and persistence validation. Tag CI ran 1,259 tests: 1,258 passed, zero failed/cancelled, one browser-only test skipped; the qualified local Chromium suite passed all 1,259. Anonymous downloads of both released architecture images passed; independent registry bytes/source/version labels verified index `sha256:921846281d9f08e64fb0cdd78265c4d59a39c7e0cac5f2bcf98d1754751c3d5f`. All 461 source-archive files match the tagged source and both public release assets were anonymously downloaded and byte-verified. Existing baseline typecheck/lint limitations below remain disclosed. This documentation does not move the tag or replace images; installed-app deployment is a separate backed-up operation.

- Resolve each site's local timezone automatically from saved precise coordinates using a pinned offline geographic resolver. ZIP-only or ambiguous locations remain unresolved and request exact coordinates; no manual timezone guess or postal-centroid inference is used.
- Default offset-free imports and new calculations to the resolved site calendar, preserve explicit Z/offset instants, and use site-local days, months and DST boundaries. Preserve existing UTC analyses and clearly label their original calculation methodology rather than silently recomputing historical results.
- Present Findings, summaries, timeline, monthly charts, exports, maintenance and review dates in the current site calendar. Preserve retained review instants, event identities, review history and original maintenance calendars; keep unresolved historical records readable and guard ambiguous or nonexistent local edits.
- Add only a derived site-timezone cache schema. Updating does not automatically rerun analyses or reimport telemetry. Back up complete app data and credentials before upgrading.
- Verification at the approved feature checkpoint: 1,259/1,259 local test executions passed, including Chromium coverage. Existing typecheck (six diagnostics) and lint (54 errors, 27 warnings) remain identical to baseline; these are disclosed pre-existing limitations, not clean gates. Publication requires exact-head production and native AMD64/ARM64 image validation.

## 2026.12.01.1 — published December 1, 2026

Published source `f226c3cf98346dc3bd5f4e9a9adb44465278212b` as `v2026.12.01.1`. Merged-main run `46721881750` and tag run `46723176864` passed. Tag CI passed 1,237 tests, with one browser test skipped there and passed in the local Chromium suite. Native AMD64 and ARM64 image and persistence smoke tests and anonymous downloads passed. The verified public index is `sha256:ed806d04b9e55613995f148a25c133a11661faf617b0b012c507f244e3b07d34`. Both release assets were anonymously downloaded and byte-verified. This documentation does not move the tag or replace images. Installed-app deployment is a separate operation.

- Automatically refresh saved ROC monitoring statuses every 15 minutes while the page is visible and promptly when returning to it, without reloading the page or triggering extra VCOM acquisition.
- Preserve the map, camera, filters, panels and selected site during status updates. Keep manual Refresh, bounded requests and retained evidence during temporary errors.
- Leave native monitoring schedules, chart refresh behavior and independent Telegram monitoring unchanged.
- Support multiple revenue-meter branches in one Array Model, with separate stored export and import readings. Use only export for Findings and loss estimates, compare it with one site-wide Expected Production series, and label incomplete coverage instead of counting unavailable export as loss.
- Preserve existing single-meter calculations, stored readings and saved analyses. Verify historical branch attribution and block stale VCOM mappings rather than reassigning export to the wrong physical meter.

## 2026.11.29.2 — published November 29, 2026

Published source `f2e8118bdb9a6a57f86d1bb0362892aca4cf5b21` as `v2026.11.29.2`. Merged-main CI `46282760910` and tag CI `46283509148` passed; tag CI verified 1,196/1,196 tests, native AMD64/ARM64 startup and persistence smoke, and complete anonymous downloads of both released images. Independent registry checks verified source/version labels and two-platform index `sha256:94948cf9e4509e8c4bf76be40b69b0ffa77520296a9aeee51992507a48b77647`. All 443 source-archive files match the tagged source; both public release assets were downloaded and byte-verified. This documentation does not move the tag or replace images. Store publication and backed-up installed-app acceptance remain separate stages; no device update is claimed here.

- Keep site status bubbles circular across desktop and mobile layouts while retaining accessible hit targets and status colors.
- Show administrative state/province boundaries over satellite imagery.
- Start the portfolio view with no site selected; load site details only after an explicit selection.
- Rename the visible Map navigation and page heading to ROC, retaining stored view identifiers and API paths.
- Leave native monitoring, existing application data and the independent Telegram cronjob unchanged.

## 2026.11.29.1 — published November 29, 2026

- Run VCOM status monitoring directly inside the self-hosted Sol Diagnostics server, independently of browser activity or Hermes. Reuse protected app-owned VCOM credentials; no shared status files, external publisher, Obsidian folder or monitoring mount is required.
- Preserve site-local hourly daylight checks, bounded meter/inverter acquisition, fresh positive-generation Online status, conservative Offline classification and explicit Unknown/Not monitored states. Keep confirmed Offline until valid positive evidence, including through night, errors and restarts; retain distinct check, evidence and attempt timestamps.
- Persist native monitor state, discovery identities and deduplicated scheduling in the existing SQLite through five additive tables. Preserve the approved map/navigation, all configured sites and unrelated application data. Back up complete app data and the private VCOM key before upgrading; reconcile audited system mappings rather than guessing identities.
- Keep the independent Hermes monitoring cronjob and its Telegram delivery running unchanged. This release does not configure, pause or retire that job.

Published source `e134fdd211946976bf007b28335d854afcd216ca` as `v2026.11.29.1`. Merged-main CI `46269374250` and tag CI `46269979611` each passed 1,191/1,191 tests and actual native AMD64/ARM64 autonomous encrypted-credential acquisition, authoritative SQLite persistence, restart/recreation deduplication and production-timer recovery checks. Tag publication anonymously downloaded both exact architecture images; independent registry verification confirmed source/version labels and two-platform index `sha256:a3456fd72a5a053d6a1d46adf4f6cce4a1e9da96d1e0216b86e4b9ef3ec3e0b9`. All 442 source-archive files match the tagged commit; both public assets were downloaded and byte-verified. Earlier native implementation acceptance covered 1,188 tests; the added shared native-image harness raises the final release suite to 1,191. This documentation does not move the tag or replace images. Store publication, complete-data backup, exact credential/identity reconciliation and installed-app acceptance remain separate gates; no live activation is claimed. Native monitoring supersedes the previous release's external-feed setup below.

## 2026.11.28.2 — published November 28, 2026

- Replace the simple site map with continuous globe-to-satellite navigation for all configured sites, dynamic country/subdivision filters, search, subdued site-name labels and a nonoverlapping map-control strip. Preserve the existing application navigation and theme.
- Overlay independent selected-site and saved electrical-model panels without changing the map camera. Show saved installed inverter AC, module DC and DC/AC ratio; retain actual model relationships without inventing physical placement.
- Read external monitoring through an authenticated, bounded, read-only adapter. Distinguish Online (observed generation), Offline, Unknown and Not monitored; preserve actual check/evidence/attempt times and upstream sticky Offline status. Only exact saved or audited site identities are accepted.
- Monitoring transport is configured separately as a read-only export-directory mount. The app performs no provider acquisition or automatic polling; explicit Refresh rereads the current export. No schema migration, dependency change or rewrite of saved data is introduced.

Published source `577249381e01e0aae3227765c9e119435a563491` as `v2026.11.28.2`. Merged-main CI `46224609489` and tag CI `46225082352` each passed 1,173/1,173 tests plus native AMD64/ARM64 hardened persistence checks. Tag publication anonymously downloaded both exact architecture image digests; independent registry readback verified source/version labels and the two-platform index `sha256:8afc2406b109627f19fb3995caccc273d93026bd71a746360b1afa48e7fe6f7c`. All 428 source-archive files match the tagged commit and both public assets were downloaded and byte-verified. Earlier feature acceptance covered 1,171 tests; the final producer/reader daylight-skip correction raises the verified release total to 1,173. This documentation does not move the tag or replace images. Store publication, backed-up installation and eligible read-only monitoring transport remain separate stages; no live activation is claimed.

## 2026.11.28.1 — published November 28, 2026

- Add manual findings directly from Findings with a short site-bound form for underperformance, outages and data issues. Save independently of analysis runs, default to Confirmed, and support editing/dismissal. Blank estimated loss is Unknown; explicit zero is accepted.
- Distribute the user-entered total over available reporting irradiance, with elapsed-time fallback when no positive resource is available. Automatically update interval allocations and site-local reporting totals when inputs change, without rerunning analysis or requiring recalculation. Include manual findings in summaries, timeline, monthly totals, charts and XLSX exports with manual provenance.
- Add comments and replies to manual and automatic findings independently of review decisions. Show Edited on revisions and retain replies under removed-comment placeholders. Preserve existing review notes and saved automatic analyses.
- Store manual findings, comments and retry receipts in the existing database through additive migration `0025_manual_findings.sql`. Preserve existing data and allow user-controlled overlapping findings without automatic duplicate checks or merging. Back up complete app data before upgrading; publication does not itself update or restart an installed app.

Published source `e3f8c31203bb8c3cbae19927cf2cc960ea0d4a80` as `v2026.11.28.1`, with the exact tracked tree approved in PR #27. Merged-main CI `46185303884` and tag CI `46185871303` each passed 1,126/1,126 tests and native AMD64/ARM64 hardened persistence smoke. Separate anonymous native pulls and source/version label checks passed in `46186505902`. The immutable two-platform image index is `sha256:f51367a2113f09907fbd4bc9dd443d2ff4b5ee6701aa03995758d9941e88aa54`. All 408 source-archive files match the tagged commit, and both public uploaded assets were anonymously downloaded and byte-verified. This documentation does not move the tag or replace its images. Store publication and backed-up on-device deployment remain separate stages; restoring older source is not a database rollback.

## 2026.11.27.2 — pending publication

- Let Production Waterfall display the supplied numeric kWh values, including numeric partial months. Sum available values within the selected period without a completeness check or filling gaps with zero. Leave upstream source quality rules unchanged.
- Match the typography of Monthly Charts and clean up the reconciliation panel with aligned amounts and a separate details section.

## 2026.11.27.1 — published November 27, 2026

- Add a Production Waterfall chart in Visuals → Charts, with period totals and a reconciliation panel in kWh. Show the projected-to-expected adjustment, confirmed estimated losses, and the independent utility actual; distinguish any remaining variance from confirmed losses.
- Keep incomplete source periods explicit, preserve known totals and explicit zeros, and support saving and restoring Waterfall views. No data migration or automatic analysis is introduced.

## 2026.11.26.1 — published November 26, 2026

- Add Confirmed estimated loss to Charts across line, bar, table, selected metrics and prior-year comparisons, using the authoritative monthly snapshot and preserving exact underlying fractions, missing/zero distinctions and saved views.
- Add read-only Unconfirmed estimated loss to Monthly comparison and Charts for effective Unreviewed or Needs review findings in the current published analysis. Exclude effective Confirmed/Dismissed and historical analyses; preserve counted interval losses, saved site-local month boundaries and explicit unknown coverage.
- Persist the complete derived Unconfirmed monthly snapshot through additive migration `0024_monthly_unconfirmed_loss.sql`. Revalidate publication/review identities on permitted reads without rewriting utility inputs, canonical telemetry, saved analyses or reviews. Preserve existing Charts mount/site/Retry-only refresh behavior and monthly draft protections.
- Extend native-image lifecycle checks with independently asserted positive Confirmed/Unconfirmed totals and exact persisted row verification before any recomputing read after restart/recreation, retaining existing authentication, hardening and persistence checks.
- No automatic downloads, imports or analysis runs. Back up complete app data before updating; publication and installed-app deployment remain separate.

## 2026.11.25.3 — published November 25, 2026

- Stop automatic Charts polling and background refresh on focus, visibility changes, or saved-preference changes. Charts load on page mount and site changes; explicit error Retry remains available.
- Preserve chart controls, saved views, source details and all stored data. No backend, schema, dependency or configuration changes.

## 2026.11.25.2 — published November 25, 2026

- Correct Actual Insolation in monthly data and charts to use uploaded hourly interval energy from the site’s mapped POA series. Sum Wh/m² by local calendar month and divide by 1,000; do not multiply by interval duration or exclude onsite, satellite, blended or generic uploaded readings based on provenance.
- Resolve historical irradiance-name aliases on the same equipment without double-counting; preserve explicit series selection, missing/zero distinctions and partial coverage. Refresh prior derived rollups without changing canonical readings, utility inputs, analyses or reviews.

## 2026.11.25.1 — published November 25, 2026

- Simplify Findings by removing its import shortcut, active-analysis and hidden-count notices, and maintenance panel. Place compact reporting From/Through controls between the site selector and reanalysis with aligned edges and responsive wrapping. Preserve date help, validation/reset, preference retry, bulk reviews and historical guards; Summaries/Timeline controls and maintenance exports/backend remain available.
- Limit mouse-hover chart popups to selected metric values, units and enabled comparison periods. Hide unrelated values from source-data breakdowns while preserving explicit pinned, keyboard-focus and table source details. No data, calculation or storage changes.
- Add read-only Confirmed estimated loss (kWh) to Monthly comparison, derived from the current published analysis and effective analyst reviews. Allocate counted losses to saved site-local months without counting historical runs or recurring summaries twice. Review/publication changes refresh automatically, including at unchanged monthly-input revisions; missing or unquantifiable losses remain explicit rather than zero. Preserve monthly drafts, exact input precision and saved analysis/review data; no schema migration, import or detector rerun is required.
- Use only authenticated measured plane-of-array (POA) sensor evidence for actual monthly insolation and its dependent metrics. Keep physical sensor identity and explicit selection separate from legacy irradiance-channel preferences; never substitute satellite, GHI or generically named imports. Preserve zero, negative and missing observations, current import ownership and exact inputs; refresh older mixed-source rollups without changing canonical readings, saved analyses or reviews.

## 2026.11.23.1 — published November 23, 2026

- Add interactive monthly Charts under Visuals, with inclusive month ranges, line/bar/table views, metric presets and calendar-aligned comparisons against one or two prior years. Read the existing authoritative monthly snapshot; preserve exact values, missing versus zero, partial coverage and reporting-source details without changing formulas or saved inputs.
- Add accessible hover, keyboard and touch details plus named My views. Save the selected range, chart type, ordered metrics and comparison settings in the app profile through additive migration `0023_chart_views.sql`; restoring a setup does not change the selected site. Preserve existing settings, imports, analyses and reviews.
- Extend the native-image persistence smoke with independently checked saved chart setups and one detached expected snapshot reused after restart and recreation. Reuse the scenario in real production-HTTP restart tests without replacing the existing monthly, canonical-data, authentication or hardening checks.

Published source `f1dbe9fd470ce6b4c50c11e4171748a429ab0fc5` as `v2026.11.23.1`. Final local, merged-source and tagged-release production builds passed 998/998 tests; native AMD64/ARM64 hardened saved-view/monthly/canonical persistence checks and separate anonymous native pulls passed. The immutable two-platform index is `sha256:d9ffbff5f074ce014cbfe1424af4990a66087c5ba44e5c103a66cf57be5bd1ac`. Public source/checksum assets were downloaded and byte-verified. The approved feature checkpoint passed 996 tests and 76 browser checks with independent specification, quality and integration approval; the release-only metadata/smoke delta also passed independent review. Six pre-existing standalone TypeScript diagnostics remain unchanged. This documentation does not move the tag or replace its images. No automatic imports or analysis runs are introduced. Community-store publication and installed-app deployment remain separate backed-up stages.

## 2026.11.21.2 — published November 21, 2026

- Add editable Unpaid energy (kWh) between Off-peak and Total production. Include it in both utility totals and every production-based calculated metric, with exact input precision, blank/zero handling and unchanged revenue. Add nullable storage through migration `0022_unpaid_energy.sql`; existing rows retain their values with the new field blank.
- Add twelve read-only monthly calculated columns: budgeted/actual specific yield and their ratio; budgeted/actual performance ratio and their ratio; actual/projected insolation; utility production versus projected and Expected Production; utility revenue versus budget; IAPR; and IAR.
- Calculate yield from saved DC module nameplate capacity and utility production. Use the existing prorated/degraded projections and selected insolation reporting source. Recalculate from saved inputs on reads, including capacity edits, without rewriting utility inputs, telemetry or saved analyses.
- Preserve exact underlying fractions. Display specific yield with two decimals and ratios as whole percentages; do not cap above 100%. Show unavailable denominators and visibly retain partial telemetry coverage. Calculated metrics add no stored rounded values, new imports or automatic analysis.

Published source `4f0d09f1b6c0c4b5026c4c5c04b89cf6f1775b83` as `v2026.11.21.2`. Combined local and tagged-release builds passed 942/942 tests; native AMD64/ARM64 hardened persistence checks and separate anonymous native pulls passed. The immutable two-platform image index is `sha256:57fcd0578375cce22e8346cf0cf33747ac6192ef0244aba92811851d5a4c8f65`. Public source/checksum assets were downloaded and byte-verified. Independent combined-feature specification, quality and integration reviews passed; real desktop/mobile browser checks verified unpaid edits and all twelve exact metrics. Six authenticated pre-existing standalone TypeScript diagnostics remain, with no new diagnostics. This publication-only documentation does not move the source tag or replace its images. Community-store publication and installed-app deployment are separate; back up complete app data before upgrading.

## 2026.11.21.1 — published November 21, 2026

- Add site-scoped monthly utility actuals for on-peak/off-peak production, revenue, energy used and invoice cost. Preserve entered decimal precision, explicit zero, blank fields and utility money credits; total either available production category without requiring both.
- Add twelve calendar-month production, revenue and insolation baselines plus an operations start date and explicit annual degradation assumption. Preview projection changes before saving, retain incomplete setup, and calculate a 300-month horizon with partial-start-month and anniversary-day proration. Display rounding does not rewrite saved values.
- Compare monthly actuals with revision-aware Expected Production and integrated irradiance from committed performance data. Show partial/missing coverage and reporting-source provenance, support explicit irradiance selection, and refresh after corrections and restart without requiring an analysis rerun.
- Add monthly configuration, utility and derived-rollup tables through an additive schema migration. Preserve imported readings, saved analyses, reviews and existing settings; upgrading does not download/import data or automatically rerun analyses.
- Package the shared monthly runtime domain module in the container image and extend the native-image persistence smoke to verify exact monthly inputs, approved projections and corrected telemetry after restart and recreation.

Published source `97fcf94d3c5feceed128844729d7ee70a6d8a473` as `v2026.11.21.1`. Release build and 906 tests passed; native AMD64/ARM64 hardened persistence checks and separate anonymous native pulls passed. The two-platform image index is `sha256:946b2fc3a0ffcfc51ad6e9a1d443ca16362363c16892f8cff0bb171fbf85a35c`. Public source/checksum assets were downloaded and byte-verified. This documentation-only update does not move the source tag or replace its images. Community-store publication and installed-app deployment are separate; back up complete app storage before upgrading. Existing standalone typecheck/lint baseline diagnostics remain distinct from the successful production build/tests.

## 2026.11.20.1 — published November 20, 2026

- Focus new analyses on site, partial-site and inverter outages plus distinct telemetry/data-quality findings. Remove the active site/inverter underperformance detectors, historical-deficit baselines, peer/shared reductions, cause attribution and recurrence generation.
- Use each timestamp's supplied, weather-adjusted site **Expected Production** as the outage-loss reference. Retain capacity/topology-based inverter allocation and recoverable transformer headroom; do not refit or cap the supplied site reference. Unsupported loss estimates remain unknown rather than using historical/peer fallback or fabricated zero loss.
- Remove underperformance visibility controls and recurring-underperformance sections/grouping from Findings and supported exports. Keep outage review, bulk selection and maintenance context, and replace the long Method explanation with concise, scope-appropriate wording.
- Add confirmed deletion in **Manage Analyses**. Remove the selected completed analysis from public views and clear its exact current publication without promoting an older result. Preserve source measurements, other analyses, review evidence and shared storage; this is not secure erasure or a disk-space-reclamation feature.
- Preserve existing stored analysis bytes and fence incompatible unfinished checkpoints. Existing analyses must be explicitly rerun to calculate losses with the new method. Upgrading does not automatically erase analyst reviews, import data or run analyses.

Published as `v2026.11.20.1` from source commit `25dec4f003f5e8e74254481359e1cad5c531ecc8`. The immutable multi-platform image digest is `sha256:e71dbdc05c629e9f57ca5e3f03b36adc04d4292e018d9a55e1b96a0d0377ec31`. Final local and tagged-release builds passed 874/874 tests; native AMD64/ARM64 hardened persistence checks and independent anonymous native pulls passed. Both uploaded source/checksum assets were anonymously downloaded and byte-verified. Independent whole-feature specification and quality/integration reviews approved the exact source. Production-HTTP and desktop/mobile browser/export coverage passed, with unchanged browser evidence retained after the final narrow backend fix. Standalone TypeScript retains exactly six reproduced baseline diagnostics, with no new diagnostics.

A controlled local analytical benchmark improved from about 2.10 seconds to 0.72 seconds on the same populated fixture; this is not a measured production latency guarantee. See [the GitHub release](https://github.com/LeroyZanzibar/sol-diagnostics/releases/tag/v2026.11.20.1) for downloads and exact CI evidence. This publication-only documentation does not move the source tag or rebuild its images. Installed-app deployment and any explicitly authorized one-time review reset remain separate backed-up operations; the release does not reset reviews or rerun existing analyses automatically.

## 2026.11.19.4 — published November 19, 2026

- Fix VCOM historical downloads failing with HTTP 400 because outgoing date parameters contain fractional seconds. Send whole-second UTC dates while preserving the exact requested instants.
- Keep persisted download plans, request identifiers, hashes, completed responses, timezone boundaries and normalization unchanged. Existing jobs do not need their stored plans rewritten.
- Preserve explicit preview/Apply, overlap approval, saved credentials, mappings and all retained data. No schema, dependency, scheduling or analysis changes; this update does not automatically retry a failed download or import data.

Diagnosis verification: three bounded read-only simulation checks isolated the timestamp representation; the millisecond form was rejected while equivalent whole-second forms returned matching responses. The diagnosis-stage production build and all 202 manual-VCOM tests passed, including regressions across ordinary and daylight-saving dates and every measurement request kind. Independent specification and quality/integration reviews approved the narrow hotfix. These checks do not claim a full live download.

Published as `v2026.11.19.4` from source commit `02f93d106f8f529a013f37d455f890e6ef3187ad`. The immutable multi-platform image digest is `sha256:ce96705983d80dc93f03978d307a58d5e40213c5d067c6816c269052fc237ee6`. Final local and tagged-release builds passed 743/743 tests; native AMD64/ARM64 hardened persistence checks and independent anonymous native pulls passed. Both uploaded source/checksum assets were anonymously downloaded and byte-verified. Independent specification and whole-versioned-hotfix quality/integration reviews approved the exact source. See [the GitHub release](https://github.com/LeroyZanzibar/sol-diagnostics/releases/tag/v2026.11.19.4) for downloads. This publication-only documentation does not move the source tag or rebuild its images. Installed-app deployment remains a separate backed-up operation; no live VCOM retry or import is initiated by this release.

## 2026.11.19.3 — published November 19, 2026

- Fix **Download range** silently failing when Sol Diagnostics is opened over ordinary HTTP, including Umbrel's local-network URL. Generate secure request identifiers with `crypto.getRandomValues` when `crypto.randomUUID` is unavailable.
- Show a visible error if a request identifier cannot be created, explicitly confirming that no request was sent. Preserve duplicate-action guards, exact-request verification, manual preview/Apply and existing saved data.
- No provider, normalization, storage, schema, dependency, scheduling or analysis changes.

Diagnosis verification: 190/190 focused UI/API/provider/store tests and the production build passed. Real-browser checks on non-loopback HTTP reproduced the enabled button's uncaught error with zero requests before the fix, then verified one synthetic start request and queued confirmation after the fix. This browser fixture uses the actual React component with offline transport; no live VCOM download was started.

Published as `v2026.11.19.3` from source commit `28e0d562c429dbe3e186d061079a6eaeedaf9262`. The immutable multi-platform image digest is `sha256:2746bdd411390b65b91ac00e01bba43ce8339d03b55c9c71970f512c5fdbf2ab`. Final local and release builds passed 740/740 tests; native AMD64/ARM64 hardened persistence checks and independent anonymous native pulls passed. Both uploaded source/checksum assets were anonymously downloaded and byte-verified. Independent specification and whole-hotfix quality/integration reviews approved the exact source. See [the GitHub release](https://github.com/LeroyZanzibar/sol-diagnostics/releases/tag/v2026.11.19.3) for downloads. This publication-only documentation does not move the source tag or rebuild its images. Installed-app deployment remains a separate backed-up operation; no live VCOM download is initiated by this release.

## 2026.11.19.2 — published November 19, 2026

- Allow each discovered VCOM field to be included or explicitly excluded. Save exclusions across reload/discovery and enforce them in request planning and normalization; excluded fields never add canonical readings. Existing imported history is not deleted. All-excluded configurations may be saved, but downloads require at least one included field.
- Suggest compatible equipment destinations with the same name/ID/alias/channel matcher and confidence levels used by CSV mapping. Preserve saved/manual mappings and exclusions; suggestions require explicit Save mappings.
- Show immediate, accessible connection-test progress through discovery and saved-state verification, with clear success/error feedback and duplicate-action protection.
- Show fixed-width masked indicators for saved API key, username, password and bearer token without returning stored values or submitting mask text. Unchanged fields preserve saved credentials.
- Keep manual preview/Apply, overlap approval, CSV imports, retained data, authentication and encryption-key protections unchanged. No scheduler, automatic analysis or SQL migration is introduced.

Pre-publication local verification: production build and 738/738 tests passed, including synthetic production-HTTP exclusions/restart/history-preservation coverage. Desktop/mobile browser checks passed for all four changes and selective preview → Apply. Standalone TypeScript retains exactly six reproduced baseline diagnostics; no new diagnostics. Live VCOM and installed-app behavior were not exercised at that checkpoint.

Published as `v2026.11.19.2` from source commit `7681f1ba07c13fe004faa0725bf56079d586b7ff`. The immutable multi-platform image digest is `sha256:d0b526316aab99b5e2426b1f92e92d149b76e002e9b2aa7f734f8ab5429d866d`. The release build passed 738/738 tests and native AMD64/ARM64 hardened persistence checks. Independent anonymous native pulls verified both architectures and the exact source/version labels. Both uploaded source/checksum assets were downloaded anonymously and byte-verified. See [the GitHub release](https://github.com/LeroyZanzibar/sol-diagnostics/releases/tag/v2026.11.19.2) for downloads and exact CI evidence. This publication-only documentation does not move the source tag or rebuild its images. Installed-app deployment is a separate stage; back up complete storage, including the independent VCOM master key, before updating.

## 2026.11.19.1 — published November 19, 2026

- Add manual VCOM imports to Performance data with the requested **Data / API setup / Field mapping / Activity** workspace, alongside the existing CSV flow.
- Save site-scoped connections and explicit equipment mappings. Encrypt provider credentials server-side with an independent private key; credentials never return to the browser.
- Download date-bounded hourly simulation, separate meter export/import, inverter energy, and combined satellite/selected-POA irradiance. Retain source and completeness evidence; partial simulation sums remain unscaled and are disclosed for review.
- Keep manual downloads running without an open browser and resume from durable downloaded responses. Imports stop at preview and require explicit Apply, including overlap acceptance. Older readings, omitted/blank corrections and saved analyses retain the existing preservation rules.
- Add a streaming, revision-pinned CSV export. Numeric negatives are preserved; formula-like text is prefixed with an apostrophe for spreadsheet safety.
- No automatic refresh, automatic analysis, or analysis-engine changes. The one-calendar-year limit applies to each download, not retained history; installed-app deployment is a separate rollout stage.

Published as `v2026.11.19.1` from source commit `0cef17be68e2a41cdac9c56565bc6a1089e2b9a0`. The immutable multi-platform image digest is `sha256:79c469fba735b86806ffb280158ffa54338b30bdbd38d5f321e2d2595b02cd92`. The release build passed 685 tests and native AMD64/ARM64 hardened persistence checks. Independent anonymous native pulls verified the exact image/source/version labels; both uploaded source/checksum assets were downloaded anonymously and byte-verified. Independent specification and quality/integration reviews approved the feature, with synthetic production-HTTP and browser coverage. Six baseline-existing standalone TypeScript diagnostics remain unchanged; live VCOM authentication was not tested. See [the GitHub release](https://github.com/LeroyZanzibar/sol-diagnostics/releases/tag/v2026.11.19.1) for downloads and exact CI evidence. This documentation records publication without moving the source tag or rebuilding its images. Back up complete app storage and preserve the independent VCOM master key before any installed-app update or data move.

## 2026.11.16.1 — published November 16, 2026

Published as `v2026.11.16.1` from source commit `bed533927225a531b672ce9a6cffa6836fbbc9cf`. The immutable multi-platform image digest is `sha256:2b460a7b99554472679af1bd17273ee76c2f31d3e5240af71c97850049a1655a`. The production build, 535 tests, native AMD64/ARM64 hardened persistence smoke tests, and independent anonymous native pulls passed. Both source/checksum assets were downloaded anonymously and their hashes matched GitHub and the local originals. See [the GitHub release](https://github.com/LeroyZanzibar/sol-diagnostics/releases/tag/v2026.11.16.1) for downloads and exact CI evidence. This documentation records publication without moving the source tag.

- Replace the single-retained-CSV model with cumulative, versioned performance data in one SQLite database per site. CSV and JSON imports preview overlaps and require explicit acceptance; only supplied matching timestamp/channel values replace saved values, preserving omissions and blank/null corrections.
- Retain immutable completed analyses, pinned input revisions, evidence and review/audit history. New corrections do not silently rewrite previous results or resolve findings absent from a later analysis.
- Add **Manage Analyses** for current/historical selection. Rename the parent navigation to **Analysis**, the findings page to **Findings**, and uploads to **Data management**.
- Apply shared current/older/unknown data-freshness filtering to Findings, Summaries, Timeline and supported exports, using the approved conservative analysis-input-range policy.
- Preserve existing published results after failed/canceled reruns, and distinguish fresh current-input analysis from original-input Retry after a failed first attempt. Bind import validation and staging to the same revision to reject concurrent grid changes safely.
- Require explicit non-destructive migration of an available legacy CSV; retain original source/import records, saved analyses and reviews. No new deletion/archive controls or retention garbage collection.
- Feature-baseline verification passed the production build, 532 tests, independent specification/quality/final integration reviews, real-browser recovery and a 1.2-million-reading storage benchmark. Release preparation added native canonical-persistence coverage and corrected a test-only temporary-directory portability issue; all 535 tests passed on the final PR, merged-source and tag runs. Six baseline-existing standalone TypeScript diagnostics remain outside this release's scope.

**Upgrade boundary:** back up the complete app data before any later authorized installation/migration. This source release does not itself update the community-store entry or installed app. Already-deleted legacy sources cannot be reconstructed; use one application instance per data volume.

## 2026.11.15.2 — published November 15, 2026

Published as `v2026.11.15.2` from source commit `f0c436d4c63fcd7365644a65f727f778bd624b94`. The immutable multi-platform image digest is `sha256:231eff9439302d98ca8bb5df67050c1d98002e9e33561c93534eb915222bb461`. The production build, 304 tests, native AMD64/ARM64 image smoke tests, and anonymous pulls passed. Release asset checksums were verified against GitHub. See [the GitHub release](https://github.com/LeroyZanzibar/sol-diagnostics/releases/tag/v2026.11.15.2) for downloads and evidence. This documentation records publication without moving the source tag.

- Group Timeline rows by issue name and stable equipment ID across recurring episodes and standalone findings.
- Preserve separate active date ranges, expandable individual occurrences, category/severity filters, overlap severity and loss details.
- Keep different equipment separate even when their display names match; leave issue detection, recurring episode records, reviews and saved data unchanged.
- Add six Timeline rendering regression tests covering grouping, equipment identity, filtering, sorting, expansion and active gaps.

## 2026.11.15.1 — published November 15, 2026

Published as `v2026.11.15.1` from source commit `134e720af6d2e1fcb2a9bdff46d07213e2fa91fa`. The immutable multi-platform image digest is `sha256:deb5cbaf899608b7659eb94d79c7ad136eeec8a54ebab46cb2e183f3227725ca`. The production build, 298 tests, native AMD64/ARM64 image smoke tests, and anonymous pulls passed. See [the GitHub release](https://github.com/LeroyZanzibar/sol-diagnostics/releases/tag/v2026.11.15.1) for source downloads and evidence. This documentation records publication without moving the source tag.

- Fix Depot performance uploads and analysis failing with `no such table: maintenance_tasks` by creating the required table through a new additive startup migration.
- Preserve existing maintenance-task records and cleanup safety checks; do not invoke legacy cleanup or delete performance data during initialization.
- Validate the maintenance table's schema before serving requests, with fresh-install, upgrade, restart, and Depot upload regression coverage.

## 2026.11.14.1 — published November 14, 2026

Published as `v2026.11.14.1` from source commit `03095fba561ad43dc9ef41211831419ff0929c8a`. The immutable multi-platform image digest is `sha256:d1d6127b86db3d0d6991eaf3626bbfe204430050484db1db97e1fc22210bd3c2`. Both native architecture images and anonymous pulls were verified. See [the GitHub release](https://github.com/LeroyZanzibar/sol-diagnostics/releases/tag/v2026.11.14.1) for downloads and verification details. The tagged source snapshot retains the pre-publication changelog; this entry records the confirmed result without moving that tag.

- Rename the displayed Foundry theme to **Light - alternate**, preserving existing saved preferences.
- Add bulk Site settings CSV upload with a downloadable template and existing-site export, preview, row-level validation, and atomic create/update.
- Adopt `YYYY.MM.DD.X` calendar release versions. `X` counts releases on that Eastern-time calendar day, starting at 1. This is the first release for November 14, 2026. The earlier `v1.0.0` tag is unchanged; the provisional `2026.11.13.2` development version was never released.
- Verify anonymous pulls of both published container architectures in release CI.

Canonical release versions live in `VERSION`. Git tags use `vYYYY.MM.DD.X`; release names and container tags use `YYYY.MM.DD.X`. npm metadata uses the implementation-only SemVer mapping `YYYY.M.D-X` (without month/day padding). CI checks that the versions agree. Recheck the date and existing GitHub releases before publishing future releases; update a pending target if the release date changes, never an already-published tag.
