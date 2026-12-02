# Native object designers — batches 1–8

## Development and release status

The native object-design feature is developed on `feature/object-design-native`
([PR #25](https://github.com/xzcode/ex-db/pull/25)). Batches 1–8 have an accepted
implementation baseline at `74685da` and form the scope of **v1.2.2**. Each new
versioned head requires fresh acceptance before publication. The prior public
upgrade baseline is v1.2.1, published from `946bf9b` on 2026-12-01 at 03:38 UTC
with eight assets. Existing release assets remain unchanged, and M14 automation
is separate. Actual release availability is recorded in
[Releases](https://github.com/xzcode/ex-db/releases).

This document describes the accepted feature scope and the release work that
follows it. Baseline validation is separated from the acceptance required for
the new candidate. Passing checks on an earlier commit does not validate later
changes or rule out subsequent findings; see
[Acceptance and evidence](#acceptance-and-evidence) and the
[v1.2.2 release notes](RELEASE_v1.2.2.md).

The workflow is informed by Navicat's [Object Designer](https://www.navicat.com/en/products/object-designer?product=navicat-for-mysql),
[MongoDB overview](https://www3.navicat.com/en/what-is-navicat-for-mongodb), and
[Redis Data Editor](https://www.navicat.com/en/products/data-editor-for-redis?product=navicat-for-redis).
EX DB uses its own UI, themes and assets. The scope below is not a claim of full
Navicat feature parity.

## Current capability matrix

| Engine | Tables, collections or keys | Views and program objects |
| --- | --- | --- |
| MySQL | Structured CREATE and staged ALTER; fields and defaults, generated fields, ordered primary keys, indexes, foreign keys, CHECK constraints, field order, supported table options | Native views, triggers, SQL functions and procedures: list, create, inspect, edit body, delete |
| MariaDB | Independent native adapter with the same supported table-design categories and MariaDB version checks | Native views, triggers, SQL functions and procedures: list, create, inspect, edit body, delete |
| SQLite | Structured CREATE, native incremental ALTER and guarded transactional rebuild; keys, indexes, CHECK/foreign keys, STRICT; generated columns for supported creation/addition operations | Native views and triggers, with transactional replacement and dependency checks; no stored-function/procedure nodes |
| MongoDB | Collection options and validator, visual nested JSON Schema, raw JSON/EJSON, guarded index operations | The collection designer does not invent relational trigger or stored-procedure capabilities |
| Redis | Six native key types; TTL/rename, text and binary values, paged String editing and guarded member operations | Key/member operations follow Redis semantics; no table or DDL abstraction |
| ClickHouse | Six supported MergeTree-family engines; scalar/compound fields, defaults, MATERIALIZED/ALIAS, codecs, key expressions, TTL, selected settings, indexes/CHECK and materialization | Ordinary views and SQL user-defined functions; functions have server-wide scope |

The table and collection entry points are available from database/object menus,
object catalogs and their workbenches. **Views & program objects** opens a native
catalog for engines that implement those objects. Redis provides **New Key** and
**Design Key** in its key workbench.

## Shared write and refresh behavior

Sessions start read-only. Enabling writes and each actual mutation use the
existing main-process confirmation. Schema and program changes re-read their
native metadata before applying a typed operation. The displayed SQL preview is
not accepted as an independently executable renderer command.

Table ALTER changes are staged and can be inspected or removed before Save.
Server engines compile the supported clauses into native ALTER statements;
SQLite applies its supported changes in a transaction. MySQL/MariaDB and
ClickHouse DDL do not inherit SQLite rollback guarantees. External concurrent
administrative DDL is not globally locked on independent servers. MySQL's
complete SHOW CREATE snapshot includes its auto-increment counter, so concurrent
inserts may conservatively invalidate a pending edit.

Entering structural editing is blocked when affected object tabs have unsaved
record changes. A successful structural change refreshes affected clean object
tabs, retaining unrelated query tabs and connection state. MongoDB index writes
and Redis member/value writes commit individually, independently of their
collection/key property forms.

## Batches 1–2: the retained foundation

The first two batches provide creation and editing across all six engines,
ordered primary-key editing, ordinary index and foreign-key editors, named CHECK
constraints, MySQL-family field positioning, and ClickHouse CHECK/table-comment
changes. They also provide collection identity/schema checks and Redis
no-overwrite creation and rename.

### SQLite transaction rebuild

For a supported existing SQLite table, type/default/nullability changes, field
order, primary keys, named CHECK and foreign-key additions/removals, and STRICT
changes use a dedicated rebuild. It retains unmodified native column/table
clauses, index definitions, owned triggers, and the auto-increment sequence.
Inside `BEGIN IMMEDIATE`, it creates a replacement, copies records, verifies
retained values and storage classes, row counts and rowid identity, restores
objects, checks foreign-key integrity, then commits. A failed check rolls back
the transaction. Foreign-key enforcement remains enabled and `schema_version`
is included in stale-schema detection. There is no overall row-count ceiling.

This rebuild is deliberately limited to ordinary, completely readable table
shapes. Inbound/self-referencing foreign keys, dependent views or external
triggers, generated/hidden columns, unsafe native grammar, special primary-key
semantics and changing a WITHOUT ROWID primary key remain protected. Rebuild
operations and rename/drop-column operations must be saved separately. Values
that would be coerced to different bytes, storage classes or rowids are rejected.
Creating a view/trigger through batch 4 does not relax these table-rebuild guards.

## Batch 3: advanced fields, expressions and constraints

The column editor exposes a dedicated advanced-properties panel. Supported
MySQL/MariaDB fields include ENUM/SET choices, column character set/collation,
`ON UPDATE CURRENT_TIMESTAMP`, fractional timestamp precision, expression
defaults, and VIRTUAL/STORED generated expressions. Structured CHECK constraints
can use either the simple comparison controls or a supported scalar expression.
SQLite creation supports expression defaults and native generated columns where
its DDL permits them; an existing complex/generated table is not silently
rewritten to fit the form.

Expressions are parsed and regenerated from a limited scalar grammar: literals,
quoted identifiers, arithmetic/comparisons, Boolean combinations, CASE,
IN/BETWEEN/LIKE, supported intervals and an engine-specific function list.
Subqueries, statement clauses, comments, parameters and unregistered functions
are rejected. Use single quotes for text and the engine's identifier quotes for
field names. The native SQL workspace remains the route for unsupported SQL;
this is not an unrestricted SQL parser.

Existing MySQL-family columns are made editable only when their complete native
column declaration can be represented. Recognized charset, collation, comment,
UNSIGNED, generated expression, expression/default value and ON UPDATE clauses
are retained. Unknown attributes keep the original declaration visible and the
column protected. Foreign-key columns remain protected from this general-purpose
column rewrite. Existing integer display widths are normalized by the designer;
ZEROFILL and other unrepresented forms remain protected.

Server guards apply to expression defaults and generated columns. MySQL
expression defaults require 8.0.13+, generated columns 5.7.6+, and enforced CHECK
constraints 8.0.16+. MariaDB's corresponding designer guards require 10.2.1+.
A server still decides whether a particular supported expression is legal in a
default, generation or CHECK context. A generated field cannot simultaneously
be configured as an auto-increment/key field or given a separate default.

## Batch 4: views, triggers, functions and procedures

The native program designer combines a paged object catalog, creation
properties, a Monaco SQL-body editor, generated SQL preview and original DDL.
It creates, loads and deletes supported objects, and changes the **body** of an
existing object while preserving its native header. Existing parameters, return
type, definer, security mode and other protected attributes are not replaced by
fresh form defaults. Native definitions outside the supported header/body
grammar remain available for inspection rather than partial rewriting.

- **MySQL/MariaDB:** view column names, ALGORITHM, SQL SECURITY and CHECK OPTION;
  trigger target/timing/event; function/procedure parameter names, types and
  directions, return type, deterministic/data-access/security characteristics and
  comment. Bodies accept the supported single statement or BEGIN/END form;
  client DELIMITER directives and executable comments are rejected.
- **SQLite:** views and triggers, including supported INSTEAD OF and WHEN
  definitions. View/trigger replacement happens in a transaction. View-owned
  triggers are restored; dependent objects require the original view column
  names/order to remain stable, and view definitions are checked before commit.
  A view with dependent external views/triggers cannot simply be dropped through
  this designer.
- **ClickHouse:** ordinary views and SQL Lambda functions. Function names are
  server-wide, which the catalog and form display explicitly. Materialized,
  Live/Window views and non-SQL functions are not exposed as ordinary editable
  objects.

A native snapshot is re-read before save/delete. For MySQL/MariaDB, the
implementation also preserves the relevant creation SQL mode/collation and
trigger ordering. MySQL routine replacement requires readable native routine
grants so they can be preserved; if that evidence is unavailable, editing is
blocked. A different connection character set or changed database collation can
also prevent safe replacement.

Changing a MySQL trigger/routine can require DROP followed by CREATE; MariaDB
uses its native replacement semantics. The UI explicitly acknowledges this
replacement path. If creation fails, EX DB attempts to retain or restore the
original definition and grants and reports the result. This is not an atomic
server transaction: temporary absence and incomplete restoration remain possible
and are reported as such. SQLite replacement instead rolls back on failure.
Saving a definition does not automatically invoke the function or procedure;
subsequent SQL and DML retain the database's normal object/trigger semantics.

## Batch 5: MongoDB visual JSON Schema

Collection validation now has a visual field tree and a raw JSON/EJSON view.
The editor locates `$jsonSchema` at the root or inside supported `$and`, `$or`
and `$nor` query-validator branches, letting the user select the subtree to edit.
Nested object properties, array items and tuple-item schemas remain navigable.

Controls support field creation/rename/removal, required fields, BSON types,
title/description, enums, numeric bounds and multiples, string length/pattern,
array length/uniqueness, property counts and additional-properties behavior.
Field changes are applied explicitly to the local validator draft; collection
Save remains disabled while a field edit is pending.

Only selected keywords are patched. Surrounding query conditions, unknown
schema keywords and untouched canonical EJSON values remain intact, including
exact long/decimal values that are not representable by ordinary JavaScript
numbers. Duplicate JSON keys, unsafe numeric conversions and other forms that
cannot round-trip through the visual controls are rejected rather than
normalized silently. Raw JSON/EJSON remains available for those definitions.
Renaming a field updates its properties/required entries; it does not infer or
rewrite semantic references inside unrelated raw query/expression clauses.

Collection identity and revision are checked again before `collMod`. Changes
apply validation rules to the server's future-write behavior and do not rewrite
existing documents. Server-side JavaScript validators remain disallowed.
Special existing capped/time-series/clustered/encrypted collections retain their
inspection-only boundary. Index operations remain independently confirmed;
removing the `_id` index is prohibited.

## Batch 6: Redis binary values and advanced members

UTF-8, Hex and Base64 modes preserve exact bytes, including NUL and invalid UTF-8.
All six native types can be created with binary values; Hash and Stream field
names can also carry binary bytes. Switching encoding transcodes the same bytes
and refuses lossy UTF-8 decoding. The key name itself still uses the existing
UTF-8 key navigation rules; arbitrary binary Key names are not newly supported.

- **String:** complete values use byte-for-byte compare-and-set. Larger values
  are read in 64 KiB pages with previous/next navigation. Editing a page checks
  the observed total length and exact page bytes, keeps that page's byte count,
  and preserves all other bytes and the existing TTL. The page size is not a
  maximum size for the stored String.
- **List:** append/prepend, indexed update, insertion before/after a selected
  item, and indexed deletion. Length and original-value checks prevent stale
  operations; a temporary unique marker inside the atomic script distinguishes
  duplicate members. Relevant command permissions are checked before the
  multi-command change where Redis supports the ACL check API.
- **Hash/Set/ZSet:** add/update/delete with exact original byte/value/score
  checks, and member/field rename that refuses to overwrite an existing target.
- **Stream:** append multiple field/value pairs and delete an exact observed
  entry. Deletion checks the ID and original fields; entries are not edited in
  place.

Hash/Set/ZSet pages support MATCH filtering. Oversized or incomplete member
previews remain non-writable. Reads retain per-page and transport budgets, and
SCAN remains a cursor scan rather than a consistent snapshot. List insert/delete
may perform native linear work on the selected list; no complete list is copied
to the renderer for those operations.

Pagination advances over delivered rows when a page reaches its display budget.
List offsets and Stream cursors advance only over those rows; Hash/Set/ZSet
retain the native SCAN cursor plus an offset within its returned batch
until that batch is consumed. A native SCAN batch larger than COUNT or the
remaining display budget therefore does not silently lose its remaining rows.
This does not add snapshot or exactly-once guarantees to concurrent SCAN.

The fixed Lua scripts compare type/original bytes in the same atomic operation
and do not revive an expired key during editing. Creation and RENAMENX still
refuse to overwrite; Cluster rename remains same-slot only. A Redis script does
not promise transaction rollback after every possible runtime failure. Partial
creation/rename or TTL failures are reported for inspection. The ordinary
command console retains its existing allowlist; the designer does not expose
arbitrary user Lua.

## Batch 7: ClickHouse structure and engine options

Creation supports **MergeTree**, **ReplacingMergeTree**, **SummingMergeTree**,
**AggregatingMergeTree**, **CollapsingMergeTree**, and
**VersionedCollapsingMergeTree**. Applicable engine arguments are structured:
version/deleted columns, Int8 sign column, and selected summing columns. The
server validates the final engine/type combination. This is not a generic
external-engine configuration editor.

The field editor supports registered scalar types and Array, Map, Tuple,
LowCardinality/Nullable combinations; supported Decimal/DateTime64/FixedString
parameters; expression DEFAULT, MATERIALIZED and ALIAS columns; and registered
compression codecs such as Delta, DoubleDelta, Gorilla, T64, ZSTD and LZ4.
Existing default kind/expression, codec and comment are recovered from native
metadata. Unsupported type grammar or additional column attributes keep a
column protected rather than erasing its native definition. AggregateFunction/
SimpleAggregateFunction state types, named Tuple fields and explicit timezone
type parameters are not included in the current structured type grammar.

Creation exposes sorting, partition, primary and sampling expressions, TTL and
selected MergeTree settings. On supported existing tables, staged changes can
modify ORDER BY, add/change/remove TTL and change the registered settings.
Changing an existing sorting expression is still subject to native MergeTree
restrictions; the designer does not silently rebuild data to make it succeed.
An existing table's partition key, engine and primary-key design cannot be
arbitrarily replaced in place.

MATERIALIZE COLUMN and MATERIALIZE INDEX are separate, explicitly confirmed
operations. They cannot be combined with unrelated staged changes. The
structure-task tab reads `system.mutations`, including server completion/error
information. Structural mutation commands request the server's synchronous
mutation setting; a timeout/disconnection is not proof that background work was
cancelled. Check the native task state before retrying.

CHECK constraints apply to future inserted rows rather than automatically
validating existing rows. Table comment editing uses its existing server-version
guard. Replicated/Distributed and arbitrary external engines, executable UDFs,
advanced projection grammar and automatic partition/engine migration are outside
this designer's current structured scope.

## Batch 8: a common desktop designer UI

Table creation/alteration, collection, Key and program designers share the same
desktop surface, theme variables and panel hierarchy. The dialogs can be resized
and maximized/restored. Headers/tabs/footer remain distinct, field grids have
sticky headers, and source/preview text remains selectable while UI labels and
titles do not.

Keyboard handling keeps focus inside an open designer and restores the prior
focus on close. Tabs support Left/Right and Home/End navigation, with ARIA tab
selection; Ctrl/Cmd+Enter invokes an enabled primary footer action. Focus rings,
accessible form labels and narrow-window layouts use the same visual treatment.
Unsaved local drafts are checked before the relevant close/reload/page-switch
operations; saving still uses the native write-confirmation flow.

New labels have English, Simplified Chinese and Traditional Chinese resources.
Other application locales retain their existing translations and the normal
English fallback for newly added messages; this is not a claim that every new
string has been translated into every supported language.

## Acceptance and evidence

### Historical accepted candidates

- Batch 1 (`c990ff1`): six-engine native object creation/editing, targeted UI
  scenarios and **47/47 PR jobs** passed. The local record included 216 unit
  passes, zero failures and 11 environment-gated skips, application/fixture
  typechecks and the production build. Its native fixtures used MySQL 8.0.46,
  MariaDB 10.11.14, ClickHouse 25.8.33.6, MongoDB 8.0.12, Redis 7.0.15 and
  file-backed SQLite. Three new designer UI scenarios and four existing
  administration/color scenarios passed.
- Batch 2 (`2036ef8`): **47/47 PR jobs** subsequently passed on that exact head.
  Its recorded local validation included 217 unit passes, zero failures and 11
  environment-gated skips; SQLite rebuild fixtures on Node 22.23.5 and 24;
  native MySQL 8.0.46/MariaDB 10.11.14 primary keys, field order and CHECK;
  ClickHouse 25.8.33.6 CHECK/comment changes; and both focused staged-edit UI
  scenarios. These results validate the old head, not subsequent batches.

### Accepted batches 1–8 baseline — 2026-12-01

Exact commit [`74685da`](https://github.com/xzcode/ex-db/commit/74685daeb119e87a66ff9da0311bf232503e9a00)
passed **47/47 PR acceptance jobs**. This is the implementation baseline for
v1.2.2; its package version was still 1.2.1.

| Check | Recorded result on the accepted baseline |
| --- | --- |
| Integrated tests | **259 passed**, zero failures; **1 existing Redis archive test skipped** because of its environment requirement. The skip is not a pass. |
| Playwright UI | **97/97 passed** in a clean full run with no live source-edit interruption. |
| Native object-design matrix | **7/7 passed**: MySQL 8.0 and 8.4, MariaDB 11.8, MongoDB 8.0, Redis 7.4, ClickHouse 25.8 and SQLite. Applicable advanced-field, program, schema and binary fixtures ran in this matrix. |
| Wider acceptance | Required integrated/native packaging, compatibility/upgrade, administration, M12, M13 and macOS checks completed on this exact head. |

Run evidence: [Verify EX DB](https://github.com/xzcode/ex-db/actions/runs/46595584763),
[native object designers](https://github.com/xzcode/ex-db/actions/runs/46595584784),
[M11 compatibility](https://github.com/xzcode/ex-db/actions/runs/46595584815),
[M12 migration](https://github.com/xzcode/ex-db/actions/runs/46595584788),
[M13 comparison](https://github.com/xzcode/ex-db/actions/runs/46595584860),
[administration](https://github.com/xzcode/ex-db/actions/runs/46595584750), and
[macOS](https://github.com/xzcode/ex-db/actions/runs/46595584785).

One M13 job's [initial attempt](https://github.com/xzcode/ex-db/actions/runs/46595584860/job/142463747615)
timed out at its cache step. [Attempt 2](https://github.com/xzcode/ex-db/actions/runs/46595584860/job/142473133418)
passed on the same head; the 47/47 result includes that retry, not an
uninterrupted first attempt of every job.

### Development fixtures and earlier local evidence

The current branch adds focused unit/UI coverage and disposable native fixtures:

| Fixture | Covered implementation |
| --- | --- |
| `scripts/test-object-design.ts` | Original six-engine create/edit and conflict checks |
| `scripts/test-object-design-rebuild.ts` | SQLite rebuild preservation, constraints and rollback |
| `scripts/test-object-design-advanced.ts` | Advanced fields/defaults/generated/CHECK and applicable engine options |
| `scripts/test-object-design-program.ts` | Native view/trigger/routine lifecycle, context and replacement behavior |
| `scripts/test-object-design-mongo-schema.ts` | Visual schema rules applied through native MongoDB collection operations |
| `scripts/test-redis-advanced.ts` | Six native binary types, range CAS/TTL, advanced members, stale snapshots and ACL failures |

An earlier 2026-12-01 local checkpoint recorded **238 unit passes**, zero failures and
11 environment-gated skips, plus successful application/fixture typechecks and
the production build. Disposable SQLite, ClickHouse, MariaDB and MySQL advanced
fixtures passed. Program fixtures passed on SQLite, MySQL 8.0.46, MariaDB 11.8.9
and ClickHouse 25.8.33.6, including native routine-grant preservation and failed
replacement recovery where applicable. Local MongoDB startup was blocked by
the execution environment, so no local native MongoDB result is claimed.
MongoDB's schema fixture and MySQL 8.4 subsequently passed in the accepted
remote matrix above. The clean 97-case UI run above supersedes the earlier
development run that needed three reruns after live source HMR interruptions.

On 2026-12-01, the Redis advanced fixture passed against a disposable loopback
Redis 7.4.1 built from the official tag. It included denied LREM/HDEL checks that
left no temporary list marker or renamed Hash field. The existing Redis
integration/policy suite plus the new byte tests passed **21/21**, with zero
failures or skips. The process was shut down after validation and only random
fixture keys/accounts were used.

The object-design workflow retains the MySQL 8.0/8.4, MariaDB, MongoDB, Redis and
ClickHouse matrix plus SQLite, and dispatches the applicable advanced/program/
schema/binary fixtures. Existing administration, M11, M12, M13 and packaged-app
gates remain part of the wider acceptance process.

### v1.2.2 — fresh release acceptance required

Review after `74685da` found that Redis members could be skipped when a page
reached its byte budget or a native SCAN batch exceeded the remaining display
budget. v1.2.2 corrects List/Stream continuation to advance only over delivered
rows and retains a native cursor plus within-batch offset for Hash/Set/ZSet.

The repair has **12 added omission regressions**, all failing against the
original implementation and passing with the fix. The combined pagination,
advanced and policy suite passed **21/21**, with no skips, and fixture typechecking
passed. A disposable Redis 7.4.1 fixture verified text and binary traversal of
130 large members for each of List, Stream, Hash, Set and ZSet (64 KiB members
and an oversized final member), plus a 512-member compact Set, with no omissions
or loops in these stable fixtures. Existing CAS/TTL/ACL cases passed. The
**2 MiB/500-row display limits**, **8 MiB per-operation wire cap**, and truncated
preview/edit protection remain unchanged. These focused repair results are
separate from the accepted baseline and the required release-head gates below.

The exact versioned release head must pass typechecks, the full unit/UI suite,
all applicable native fixtures, integrated/native packaging, administration,
M11, M12, M13 and macOS checks. In particular, native upgrade tests must start
from the **actual public v1.2.1** and install **v1.2.2 on macOS ARM64, Windows x64
and Linux x64**. The old head's checks and earlier upgrade baselines cannot
satisfy that gate.

The [v1.2.2 publisher](../.github/workflows/publish-v1.2.2.yml) additionally
requires **47 successful jobs across seven workflows** on the exact master
release commit and verification of five native installers plus three SHA-256
manifests. The existing signing policy remains macOS ad-hoc without notarization
and Windows without commercial code signing. Earlier baseline results cannot
substitute for these release gates. See [release notes](RELEASE_v1.2.2.md).

## Implementation references

- [Typed table design](../src/shared/object-design.ts), [scalar expressions](../src/shared/design-expression.ts), [native MySQL column recovery](../src/shared/mysql-column-design.ts)
- [Program definitions](../src/shared/program-design.ts) and [native program operations](../src/main/operations/program-design.ts)
- [MongoDB schema patching](../src/shared/mongo-schema.ts), [Redis byte transport](../src/shared/redis-binary.ts), [ClickHouse options](../src/shared/clickhouse-design.ts)
- [SQLite generalized ALTER TABLE](https://www.sqlite.org/lang_altertable.html), [MySQL CHECK constraints](https://dev.mysql.com/doc/refman/8.0/en/create-table-check-constraints.html)
- [ClickHouse ALTER CONSTRAINT](https://clickhouse.com/docs/reference/statements/alter/constraint), [ClickHouse MODIFY COMMENT](https://clickhouse.com/docs/reference/statements/alter/comment)
- [Redis scripting semantics](https://redis.io/docs/latest/develop/programmability/eval-intro/), [ioredis binary commands](https://github.com/redis/ioredis)

### v1.2.3 — desktop acceptance corrections

See [v1.2.3 release notes](RELEASE_v1.2.3.md) and
[PR #26](https://github.com/xzcode/ex-db/pull/26) for the table design layout,
main-owned long-operation confirmation, unchanged collection protection,
MySQL/MariaDB catalog classification and table rename changes. Native rename
uses bound metadata parameters; MongoDB writes only changed validation
attributes after rechecking the baseline. The previously documented
v1.2.2 validation is historical evidence, not validation of v1.2.3.


Brand migration: EX DB (formerly DB EX), repository xzcode/ex-db. Historical releases retain their published asset names; internal compatibility identifiers are unchanged.
