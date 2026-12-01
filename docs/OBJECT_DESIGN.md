# Native object designer — all six database engines

## Reference and design

Navicat's [Object Designer](https://www.navicat.com/en/products/object-designer?product=navicat-for-mysql)
provides a tabbed object-creation interface. Its [MongoDB overview](https://www3.navicat.com/en/what-is-navicat-for-mongodb)
and [Redis Data Editor](https://www.navicat.com/en/products/data-editor-for-redis?product=navicat-for-redis)
describe engine-specific object and value editors. DB EX uses these workflow
ideas, not copied artwork or UI assets. The DB EX implementation keeps its
own themes, localization, native write confirmation and independent database
capability boundaries.

This feature branch is based on the separately accepted v1.2.1 administration
patch. No M14 automation changes are included. The package version remains
the base development version until the next release candidate is selected;
do not overwrite v1.2.1 release assets.

## Implemented first complete six-engine batch

### Relational and analytical objects

- Database, table context menu, object-list toolbar and object workbench
  expose Create table / Design table. Creation uses a tabbed field editor,
  index editor, foreign-key editor (SQL family / SQLite), table options and
  SQL preview. ClickHouse additionally supports sorting/partition keys
  and native minmax, set(100), bloom_filter(0.01) skipping indexes.
- New tables can include ordered composite keys, common supported scalar
  types, lengths/precision, nullability, auto increment, unsigned,
  literal/current-timestamp defaults, encoding/engine/comment options.
  Ordinary foreign-key mappings and delete/update rules are structured;
  normal/unique secondary indexes support ordered columns. SQLite creates
  the table and indexes in one transaction.
- Existing-table designer loads native metadata and original DDL, including
  actual fields, indexes, foreign-key metadata, visible constraints and
  trigger definitions, and engine-specific options. It stages explicit
  ADD, RENAME, MODIFY (representable fields on MySQL/MariaDB/ClickHouse),
  DROP COLUMN, index add/drop, SQL-family foreign-key add/drop and
  SQL-family table engine/default-encoding/comment changes. Primary
  keys and unsupported column attributes are protected from lossy rewrites.
- User can inspect or remove staged changes and review actual SQL. Main
  process re-reads the original schema and compares the complete snapshot
  before applying typed changes. It never executes arbitrary DDL from the
  renderer's preview string. MySQL/MariaDB/ClickHouse issue native ALTER
  commands, SQLite executes all statements inside BEGIN IMMEDIATE/COMMIT
  and rolls back on failure. External concurrent administrative DDL is
  not globally locked on independent servers; use a quiescent schema.
  MySQL SHOW CREATE includes the auto-increment counter, so a concurrent
  insert can conservatively invalidate the original snapshot.
- No unconfirmed whole-table rebuild, implicit replacement or disabling
  of foreign-key enforcement. Affected clean object tabs are refreshed by
  reopening; unrelated queries and connection state are preserved.
  Dirty object tabs block entering structure editing.

### MongoDB

- Collection creation/editing tabs: properties, validation, indexes,
  command preview. Creation supports ordinary collection options, default
  collation locale and capped settings where the server permits.
- Native JSON/EJSON validator with strict/moderate/off and error/warn.
  Existing ordinary collection options and indexes load from server;
  UUID-derived identity and schema revision are rechecked before collMod.
  No server-side JavaScript validators. Existing documents are not rewritten.
- Visual index fields/directions, unique/sparse/hidden, TTL and partial
  filter options reuse guarded native index operations. Create the
  collection first, then manage indexes. Index changes are individually
  confirmed and immediately applied; validator changes are saved separately.
  _id index removal is prohibited. Special capped/time-series/clustered/
  encrypted collections are inspection-only in the editor.

### Redis

- Key designer creates String, Hash, List, Set, ZSet and Stream with
  native initial values/member rows and explicit TTL. Fixed Lua checks
  destination absence and creates native data; no overwriting existing keys.
- Existing Key designer loads type, TTL, value and paged members. Key rename
  uses RENAMENX; optional TTL change preserves existing expiry by default.
  Cluster rename is same-slot only. String editing uses existing value CAS.
- Visual member add/edit/delete where native semantics permit. Fixed Lua
  checks type and original hash/list/zset member value or existence and
  prevents resurrecting an expired key. No-clobber add for hash/zset/set.
  Large/truncated or ambiguous UTF-8 previews cannot target existing member
  edits. Stream entries can be appended or deleted, not updated; list
  supports append and indexed value update, not arbitrary delete-by-index.
- Member writes have separate confirmation and immediate commit. A Redis
  script is atomic with respect to other commands, but a later TTL ACL
  error does not roll back an earlier create/rename: report partial write.
  Native command console remains available for advanced supported operations.

## Current boundaries / follow-up

This is not a claim of full Navicat parity. SQLite uses native add/rename/drop
column operations; automatic table rebuild for type/primary-key changes,
advanced foreign-key/constraint changes and preserving all dependent views/
triggers still need a dedicated migration implementation. MySQL-family
primary-key changes on existing tables, full expression/check and trigger
design, exotic data types, column reordering and advanced engine-specific
DDL are still follow-up work. ClickHouse protects existing key expressions
and complex defaults/codecs; partition/sorting-key redesign and mutation
tracking beyond the current native ALTER confirmation need additional work.
MongoDB advanced collMod options and visual JSON schema construction
beyond the editable native validator, and Redis binary/member advanced
editing are follow-up. Unsupported objects show original metadata rather
than fake writable controls.

## Local acceptance

Disposable native MySQL 8.0.46 and MariaDB 10.11.14 created tables with
foreign keys/indexes, retained data and defaults across guarded ALTER
and rejected stale revisions. SQLite file-backed create/index/FK and
transactional incremental ALTER passed. ClickHouse 25.8.33.6 created a
MergeTree with partition/sorting key and skipping index, altered fields/
indexes and retained data. MongoDB 8.0.12 validated document rules, rejected
a stale collection snapshot and applied collMod without rewriting documents.
Redis 7.0.15 created all six native types with TTL, rejected duplicate keys,
prevented rename overwrite, preserved content on rename, and rejected
stale hash member updates. Only isolated loopback test databases and
temporary files were used.

Three new UI scenarios passed: staged table change and SQL preview, MongoDB
validator/command preview, Redis native initial members and TTL. The four
relevant previous administration/color UI cases also passed (Redis scenario
initially exposed a missing accessible select label, which was corrected).
216 unit tests passed with zero failures and 11 local environment-gated
integration skips; application/fixture typechecks and production build
passed. New seven-job native object-design CI covers six engine images
(MySQL 8.0/8.4, MariaDB, MongoDB, Redis, ClickHouse) and SQLite. Existing
M11/M12/M13/administration gates remain enabled for the feature branch.
Remote and packaged acceptance are still required before release.

## Advanced relational designer — batch 2

The first six-engine candidate c990ff1 passed all 47 PR acceptance jobs:
seven native object-design, six administration, fifteen M11 compatibility/
upgrade, seven M12, seven M13, four integrated/native and one macOS ad-hoc.
This batch extends the same independent feature; v1.2.1 is unchanged.

- MySQL/MariaDB: ordered primary-key editor, native single ALTER for
  dropping/adding the selected key, field positioning FIRST/AFTER from
  validated original native declarations, supported auto-increment
  edits, named CHECK creation/removal and creation-time CHECK settings.
  Primary key fields must be non-null; existing auto-increment must retain
  a valid leading primary key or be explicitly disabled before changing
  the key. CHECK support is server-version checked (MySQL >=8.0.16,
  MariaDB >=10.2.1). Unsupported original declarations remain protected.
- SQLite: type/default/nullability edits of representable columns,
  column ordering, ordered primary-key selection, named CHECK and
  foreign-key addition/removal, and STRICT toggle. A rebuild uses the
  original native table definition's complete unmodified column and
  table clauses, index SQL and owned trigger SQL. Inside BEGIN IMMEDIATE,
  create a uniquely scoped replacement, copy retained records using
  native SQLite, validate exact row counts, storage classes, values and
  rowid identity before swapping, restore indexes/triggers and preserve
  the auto-increment sequence, and check foreign-key integrity before
  commit. No writable_schema or disabled foreign-key enforcement. Failure
  rolls back the entire transaction; schema_version adds stale-schema
  detection. No overall row-count ceiling is introduced.
- Rebuild scope: ordinary fully readable tables, including existing
  outgoing foreign keys, table-owned triggers, partial/expression indexes
  and CHECK clauses. Inbound/self-referencing foreign keys, dependent
  views or external triggers, hidden/generated columns, unsafe grammar,
  special primary-key semantics and changing WITHOUT ROWID primary keys
  remain guarded. Rebuild and rename/drop column operations must be
  saved separately. Type conversions that would change original storage
  class/value or rowid are refused rather than silently coercing data.
  Unchanged complex inline declarations can be retained verbatim; only
  supported simple fields are directly editable. Original table options
  STRICT/WITHOUT ROWID are preserved unless STRICT is explicitly changed.
- ClickHouse: native CHECK creation/drop and table comment editing
  (comment supported from 23.9), actual named constraint metadata.
  CHECK applies to future inserts, not automatic validation of old rows.
  Existing sorting/partition key redesign remains out of scope.
- Common UI: ordered Primary key tab, field-position chooser, structured
  named CHECK editor and staged actual SQL preview; SQLite capability
  diagnostics and ClickHouse CHECK semantics displayed explicitly.
  English, Simplified and Traditional Chinese labels are complete for
  the added features, with existing language fallback retained.

References: [SQLite generalized ALTER TABLE](https://www.sqlite.org/lang_altertable.html),
[MySQL CHECK constraints](https://dev.mysql.com/doc/refman/8.0/en/create-table-check-constraints.html),
[ClickHouse ALTER CONSTRAINT](https://clickhouse.com/docs/reference/statements/alter/constraint),
[ClickHouse MODIFY COMMENT](https://clickhouse.com/docs/reference/statements/alter/comment).

### Batch 2 acceptance

Real MySQL 8.0.46 and MariaDB 10.11.14: composite key change, native
column ordering retaining the original declaration, CHECK enforcement
and removal, existing rows/defaults/foreign key retained. ClickHouse
25.8.33.6: CHECK enforcement on new insert and removal, comment change.
SQLite original and advanced fixtures passed on Node 22.23.5 and Node
24: exact signed 64-bit and binary values, owned trigger behavior,
partial index, original and new CHECK/foreign keys, STRICT, ordered
composite primary key, rowid, deleted high sequence retained, stale
schema rejection and transaction rollback on constraint/data-conversion
failure. The new fixture runs in the existing seven-job object-designer
CI matrix. Application and fixture TypeScript checks and production
build passed; 217 unit tests passed, zero failed, 11 local environment
skips. Both staged-edit UI scenarios passed after fixing explicit
accessible labels; initial Chromium target crashes were environmental
and recovered after removing the ignored previous linux-unpacked output.

This batch does not change MongoDB or Redis behavior. Their first-batch
native create/edit CI passed; advanced visual JSON Schema, binary editing,
full member management, trigger design, complex SQLite dependent-object
rebuild, and ClickHouse key/partition redesign remain follow-up. Do not
claim full Navicat parity or release until exact-head remote CI passes.
