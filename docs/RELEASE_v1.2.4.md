# EX DB v1.2.4 — Brand rename, query document workflow and macOS icon

- The repository is now xzcode/ex-db and the product is EX DB. New installers use EX-DB names. Legacy app identity, profile directory, encryption and interchange format markers remain unchanged; earlier releases keep their original filenames.
- Active connection and object tabs use a distinct theme-aware surface, a separate 3-pixel accent indicator and stronger text. Connection color markers remain independent of selection.
- The query name appears in its tab, not in a permanent editor input row.
  First Save and Save As prompt for a name; subsequent Save updates the
  existing query. Page size moves into the execution toolbar.
- Closing a modified query offers Save, Don't Save and Cancel. Cancelled
  naming or failed persistence keeps the tab and its edits. Explicit
  discard clears the recovery draft after outstanding recovery writes.
  Query-result changes are separate database operations, never implicitly
  committed by saving a query document.
- The behavior applies to the saved-query editor across SQL and MongoDB
  engines and explicit query-tab/database/connection close. Native whole
  application quit is unchanged; recovery remains available for abnormal exits.
- Include the latest approved EX Brand V2.4 application artwork, pinned to the brand repository revision d323d9f.
- Package the locked EX artwork using the full-canvas Icon Composer asset
  catalog on macOS; avoid the runtime Dock PNG override in packaged apps.
  Keep the original artwork, Windows/Linux assets and ICNS fallback.
  Verify CFBundleIconName, Assets.car, code signature and export the actual
  AppKit-resolved icon on macOS 26. Visual confirmation on the user's Finder
  and Dock remains the final platform appearance check.

Release requires all seven workflows (44 required jobs) on the final master SHA,
including all database compatibility checks, native package builds, actual
application launch checks and macOS icon evidence. The v1.2.4 brand rename
alone is exempt from the three previous-version installer upgrade jobs;
the upgrade fixture remains available for manual and later-release validation.
No upgrade guarantee is made for this renamed release.
macOS is ad-hoc signed and not notarized; Windows is not commercially signed.
