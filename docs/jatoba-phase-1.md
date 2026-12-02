# Jatoba Citation Manager · Phase 1

Jatoba extends Citewatch, originally authored by Ben (bensblueprints). See the [original MIT license](../LICENSE). Phase 1 runs on the existing React/Vite frontend, Express API and SQLite database. Electron uses the same API and database migrations in its existing user-data location.

## Use Phase 1

1. Run `npm ci`, `npm run build`, and `npm start`. Open a business from the dashboard. Set `ADMIN_PASSWORD` in the environment or ignored `.env` before exposing the service. Live Google Places lookups are optional.
2. In **Citation corrections**, select directories and choose **Create correction tasks**. A second request skips directories that already have an open bulk task. Mark each task **Pending**, **In progress**, **Submitted**, or **Verified** as you complete the work manually. These statuses are local records.
3. To move a business, select the affected directories and choose **Record relocation**. Review the previous canonical address and enter the new address. Saving records both addresses, changes the canonical address, reclassifies existing audits, and queues the selected address corrections in one transaction. Ordinary profile edits remain available. Each recorded move has its own history and tasks.
4. To update the inventory, choose **Edit directory** on an audit checklist entry. Inventory changes apply across businesses. Fill in a verified edit URL when available. The 21 requested Canadian inventory entries are available alongside the legacy directories.
5. Choose **Export CSV** to get the template and existing audited citations for the current business. Choose **Import CSV** to update those records. Import matches a directory by its inventory name, with an unambiguous case-insensitive fallback. Use one row per directory. Omitted columns preserve existing text fields, and blank text cells clear them. Use a UTF-8 CSV with a header and one or more citation fields. The server validates every record before writing the batch.

CSV fields are `directory,current_name,current_address,current_phone,listing_url,notes,last_checked_at,recheck_interval_days`. Use epoch milliseconds for audit timestamps and positive integers for recheck intervals. Rows without a timestamp are treated as audited at import time. CSV size is subject to the API's 256 KB JSON request limit. Export quotes cells and escapes formula-like values for spreadsheet use. Re-import recognizes that escape. The format transports audited citations and recalculates their NAP status. Use a SQLite backup for full business, relocation, session, or task history.

## Upgrade an existing instance

Use SQLite's backup command or stop the application before taking a filesystem backup. The first launch applies a versioned transaction that adds relocation history and correction task fields and expands the inventory. It retains existing business, directory, listing, task, and session IDs, retains existing directory URLs and categories, and uses the current Apple Business Connect name for the legacy seeded Apple row. Inventory changes made after the migration persist across restarts. Back up again before downgrading to older application code.

## Scope and Phase 2

- The cloud egress proxy denied live URL verification. Newly seeded directories have blank edit URLs. Existing Citewatch links and local inventory entries are retained. Verify ownership, country coverage, redirect destinations, and supported correction channels before distributing any default URLs.
- Canadian normalization recognizes province and territory names and codes, postal-code formatting, common English and French abbreviations, and unit-civic conventions when Canadian context is present. It compares address strings and does not validate postal deliverability or geocode them. Re-audit existing records to update classifications stored before the upgrade.
- Audit-generated fix tasks and manually tracked correction tasks have separate lifecycles. Corrections and verification currently require human action. Phase 2 should start with read-only directory scans and a per-directory capability matrix. Add explicit approval for each external submission and retain evidence for published listing verification.
- Run the native macOS DMG and Electron smoke checks on macOS CI before distributing an updated package. Use the existing [macOS build workflow](../MAC-BUILD.md). Phase 1 uses the current Electron package identity and database path so installed users keep their local data.
