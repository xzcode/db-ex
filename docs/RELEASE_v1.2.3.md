# DB EX v1.2.3 — Object designer and database workspace refinements

This maintenance release addresses real desktop acceptance feedback on v1.2.2.
The published upgrade baseline is [v1.2.2](https://github.com/xzcode/db-ex/releases/tag/v1.2.2), commit \`375b523\`. Earlier releases and their assets remain unchanged.

## Changes

- Table creation: the table name is in a shared header; storage engine,
  encoding, collation and table comments are available only under Table
  Options. Fields have the available editing space, and generated DDL has
  its own SQL Preview tab.
- Database operation confirmation: a main-owned sandboxed, theme-aware
  modal replaces the native system message box. It has a bounded,
  resizable, scrollable syntax-colored preview and full-preview copy;
  long previews can expand inside the window. For exceptionally large
  content, the visible excerpt is limited to 256 KiB and full text remains
  available through Copy. Explicit decline is not an execution error, and
  preserves the user's draft; database errors and uncertain writes remain
  visible.
- MongoDB collection design: existing collections cannot be saved without
  a real change. Formatting-only validator changes are ignored. collMod
  receives only modified validation attributes, with the native revision
  and identity rechecked; opening a designer does not modify the server.
- MySQL/MariaDB database navigation: tables, views, functions, procedures,
  triggers, events, queries and backup entries use distinct SVG artwork.
  Program categories open the existing native designer; event definitions
  can be viewed. Backups open the configured native tool workflow.
- MySQL/MariaDB ordinary table rename: use the table context menu.
  The main process validates the scope and new name, binds metadata
  parameters and executes native RENAME TABLE without replacing an
  existing target. The catalog is refreshed after success. Queries or
  views referring to the old name are not rewritten automatically.

## Acceptance and distribution

Publication requires all seven acceptance workflows and 47 successful
jobs for the same final master release commit, including native database
fixtures, desktop UI, all three installer/launch checks and upgrades
from the actual published v1.2.2 on Linux x64, macOS ARM64 and Windows x64.
The publisher verifies five native packages and three SHA-256 manifests
before publication. macOS is ad-hoc signed and not notarized; Windows is
not commercially code signed.

Events are inspection-only in this release. Native backup/restore still
requires the relevant installed executable. No changes are made to the
user's production databases as part of acceptance. See [PR #26](https://github.com/xzcode/db-ex/pull/26).
