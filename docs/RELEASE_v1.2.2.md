# DB EX v1.2.2 — Native object designers

Native object-designer batches 1–8 extend creation and editing across DB EX's
six database engines. The prior published upgrade baseline is
[v1.2.1](https://github.com/xzcode/db-ex/releases/tag/v1.2.1), released from
`946bf9b` on 2026-12-01 at 03:38 UTC with five native installers and three
SHA-256 manifests. Previous versions, tags and assets remain unchanged.

## New features — batches 1–8

- **Native creation and editing:** table, collection and Key designers across
  MySQL, MariaDB, SQLite, MongoDB, Redis and ClickHouse. Supported table changes
  are staged with generated DDL previews. Ordered primary keys, indexes,
  foreign keys, named CHECK constraints and supported table options retain
  each engine's native behavior. Ordinary SQLite table changes can use a
  guarded transactional rebuild that verifies values, storage classes, rowids,
  indexes, triggers, sequences and foreign-key integrity before commit.
- **Advanced fields and constraints:** MySQL/MariaDB ENUM/SET choices, column
  charset/collation, ON UPDATE, expression defaults and generated fields;
  supported SQLite expression defaults/generated-column creation; and a
  scalar-expression CHECK editor. Supported existing native declarations are
  recovered without discarding unknown attributes.
- **Views and program objects:** native catalog, creation, inspection, body
  editing and deletion for MySQL/MariaDB views, triggers, SQL functions and
  procedures; SQLite views/triggers; and ClickHouse ordinary views and SQL
  functions. Existing headers, creation context and applicable grants are
  preserved and checked before replacement.
- **MongoDB visual JSON Schema:** nested properties and array items, BSON
  types, required fields, enum/range/string/array constraints, and raw
  JSON/EJSON editing. Changes patch selected rules while preserving unknown
  clauses, surrounding query validators and untouched exact BSON values.
- **Redis binary and member editing:** UTF-8, Hex and Base64 preserve exact
  bytes across all six native types. String values support 64 KiB page editing
  with original-byte/length checks; Lists support positional operations;
  Hash/Set/ZSet members support guarded rename; Streams support multiple
  field/value pairs. Value/member writes use original-value checks and preserve
  existing expiry.
- **Redis pagination repair:** List and Stream continuation advances only over
  displayed members. Hash/Set/ZSet retain the native SCAN cursor and a position
  within its returned batch, so reaching the display budget does not skip
  members already fetched but not shown. Display/wire limits and incomplete
  preview protection remain unchanged; SCAN retains its non-snapshot semantics.
- **ClickHouse structure options:** six MergeTree-family creation engines,
  structured engine arguments, compound field types, DEFAULT/MATERIALIZED/ALIAS,
  codecs, key expressions, TTL and selected settings. Column/index
  materialization is a separate confirmed action with native task status.
- **Shared designer interaction:** resizable and maximizable dialogs, consistent
  theme/spacing, selectable data and SQL, keyboard tab/focus navigation,
  accessible form labels and explicit protection for unsaved drafts. New
  messages have English, Simplified Chinese and Traditional Chinese resources;
  other locales use the existing fallback behavior.

## Native boundaries

Sessions start read-only. Enabling writes and actual mutations retain native
confirmation; save/delete re-check supported native metadata and identities.
The displayed SQL preview is not an arbitrary renderer execution channel.

- Unknown or unrepresentable native definitions remain protected. The scalar
  expression grammar is finite and server version/context rules still apply.
  SQLite rebuilds do not cover complex dependencies or every native table
  shape; supported replacements roll back when verification fails.
- MySQL trigger/routine replacement can require DROP followed by CREATE and
  cannot promise atomic rollback. The designer preserves readable grants and
  creation context, attempts recovery on failure, and reports incomplete or
  uncertain outcomes. Creating a definition does not invoke stored programs.
- MongoDB validator changes do not rewrite existing documents. Advanced raw
  rules are retained, unsafe visual numeric conversions are rejected, and
  server-side JavaScript remains disallowed. Special collection types retain
  their inspection-only boundary.
- Redis Key names retain UTF-8 navigation; arbitrary binary Key names and
  incomplete member edits are not introduced. SCAN is not a snapshot and
  Cluster rename remains same-slot. A script does not guarantee rollback after
  every possible runtime failure. Value/member writes are separate from Key
  property changes.
- ClickHouse external/Replicated/Distributed engines, materialized-view
  design, executable UDFs and automatic changes to an existing engine or
  partition layout are outside this structured scope. A mutation timeout is
  not proof that the server cancelled its work.

Existing M12 migration and M13 comparison/synchronization retain their documented
scope, including ClickHouse manual-review-only difference synchronization.
**M14 scheduling and automatic task execution are not included.**

## Accepted implementation baseline

Commit [`74685da`](https://github.com/xzcode/db-ex/commit/74685daeb119e87a66ff9da0311bf232503e9a00)
completed batches 1–8 and passed **47/47 PR acceptance jobs**. Its recorded
results are **259 integrated tests passed**, zero failures and **one existing
Redis archive environment skip**; **97/97 UI cases in a clean full run**; and
**7/7 native object-design jobs**, covering MySQL 8.0/8.4, MariaDB 11.8, MongoDB
8.0, Redis 7.4, ClickHouse 25.8 and SQLite. The skip is not counted as a pass.

One M13 job timed out at its cache step on the initial attempt; its second
attempt passed on the same commit. The [full evidence record](OBJECT_DESIGN.md#acceptance-and-evidence)
links both attempts and all seven workflow runs. These results accept that
implementation baseline; they do not substitute for the versioned release
gates below.

The subsequent Redis pagination repair has **12 added regressions**, all failing
before the fix and passing afterward. Its combined pagination/advanced/policy
suite passed **21/21 with no skips**, and fixture typechecking passed. Isolated
Redis 7.4.1 verified text/binary traversal of 130 large members for each of the
five member types, a compact 512-member Set, and the existing CAS/TTL/ACL cases.
The 2 MiB/500-row display and 8 MiB per-operation wire limits and truncated-preview
editing protection are unchanged. These focused results remain separate from
the required release-head checks.

## Release gates and installation

Publication requires the following checks:

1. Pass application/fixture typechecks, the complete unit/UI suite, relevant
   native object-design fixtures and all required integrated/native packaging,
   administration, M11, M12, M13 and macOS checks on the exact versioned
   candidate head.
2. Verify native upgrades from the **actual published v1.2.1 to v1.2.2** on
   macOS ARM64, Windows x64 and Linux x64. Earlier upgrade paths and results
   from `74685da` cannot substitute for this check.
3. Before publication, the [v1.2.2 publisher](../.github/workflows/publish-v1.2.2.yml)
   requires **47 successful jobs across seven workflows** on the exact master
   release commit and verifies all **five native installers and three SHA-256
   manifests**. A successful build or optional artifact upload alone is not
   release evidence.

The native packages retain the existing release signing policy:

| Platform | Installers | Signing policy |
| --- | --- | --- |
| macOS ARM64 | DMG and ZIP | Ad-hoc signed, **not notarized** |
| Windows x64 | NSIS EXE | Not commercially code-signed |
| Linux x64 | DEB and AppImage | Installer checksums supplied with the release |

Verify the appropriate installer checksum. Native Linux upgrade tests extract
the DEB into a private prefix rather than changing
the OS package database. See the [complete designer scope and evidence](OBJECT_DESIGN.md),
[roadmap](ROADMAP.md), and [macOS installation notes](MAC_INSTALL.md).
