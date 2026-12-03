# M13 — data difference comparison and synchronization

## Batch 1: implemented read-only comparison

- Toolbar Data comparison dialog; select saved source and target connections,
  database and explicit table/collection, or explicit Redis Key glob.
- Compatible ordinary objects on the same engine, or compatible MySQL/MariaDB
  definitions; default unique non-null primary key (including composite keys)
  on SQL and SQLite, MongoDB native BSON _id, Redis binary key, explicitly
  selected unique non-null fields on ClickHouse or custom SQL comparisons.
- Native typed record streaming; encrypted local SQLite scratch index,
  keyed fingerprints, source-only, target-only, changed, identical counts.
  Result pages of 50/100/200, selected record detail, changed top-level
  fields, side-by-side JSON previews. Preview truncation is labeled.
- Separate migration endpoints with existing connection/transport guards;
  source and target read-only transactions where supported, owner-scoped
  job identity, explicit cancellation, duplicate/null key rejection,
  same-object alias rejection and metadata recheck.
- Bounded batches and event-loop yields; no application-imposed total row cap.
  Disk use grows with compared data. Scratch records and key previews use
  authenticated encryption with random per-job in-memory keys; fingerprint
  keys are separate. Closing/replacing/cancelling cleans scratch state.
  A process crash can leave encrypted temporary files; they are not a
  recoverable job and automatic stale-directory cleanup is not implemented.
- The SQL key match uses typed value representation, not server-specific
  collation equivalence. MongoDB comparison uses exact native BSON bytes
  (field ordering or numeric BSON type can differ); Redis compares native
  DUMP serialization, not semantic equality of unordered collections,
  and excludes expiry from equality. The two endpoints do not share a
  globally consistent point-in-time snapshot. Live mutations can affect
  observed results; comparison alone is not proof of safe subsequent writes.
- No source/target data write APIs exist in this batch. The UI preview is
  bounded, not an export or a synchronization command.

## Local acceptance

- MySQL 8.0.46, MariaDB 10.11.14, MongoDB 8.0.12, Redis 7.0.15 and
  ClickHouse 25.8.33.6: independent disposable loopback native servers,
  routed source and direct target, exact same/changed/source-only/target-only
  counts, typed numeric and binary values, repeated read-only comparison.
  MongoDB additionally checks Int32 vs Int64; Redis verifies TTL exclusion.
- SQLite: 100,001 records on each side; 99,999 identical, one changed,
  one source-only and one target-only; composite key, signed 64-bit
  boundary, exact decimal text and BLOB. Duplicate/null keys, same-object
  alias, owner rejection, cancellation, unchanged counts and cleanup passed.
- Dedicated unit tests for request validation, encrypted disk index,
  typed difference pagination, duplicate scans, cancellation and i18n.
- Seven-job independent M13 CI matrix configured (MySQL 8.0/8.4,
  MariaDB 11.8, MongoDB 8.0, Redis 7.4, ClickHouse 25.8, SQLite).
  Local server tests do not claim remote mTLS or native package acceptance.

## Remaining milestones

1. Immutable selected-row write plan, explicit insert/update/delete policies,
   native confirmation, current-row fingerprint recheck and conflict report.
2. Transactional SQL and SQLite apply; engine-specific MongoDB, Redis and
   ClickHouse mutation semantics, cancellation and uncertain-write handling.
3. Multi-object plans, saved presets and difference/plan export.
4. Extended scale, transport, conflict, recovery, desktop UI and exact-candidate
   release gates. Keep the published v1.1.0 baseline unchanged.

Final local regression: optimized SQLite fixture completed in 41,375 ms;
207 unit tests passed (11 environment-gated skips, no failures), three
focused Playwright scenarios passed, and production build plus both
TypeScript checks passed. The bundle-size warning is non-blocking.

## Final functional candidate — v1.2.0

The first batch's "read-only" description above is historical. The comparison
operation itself is still read-only; the final candidate introduces a separate,
explicitly confirmed synchronization workflow.

| Stage | Implemented scope |
|---|---|
| M13.1 | Six-engine native typed comparison, encrypted scratch index, key identity, pagination and detail |
| M13.2 | Immutable one-use multi-object difference plan; explicit selected IDs or all records of explicitly selected operation types; delete never preselected; native confirmation with target scope |
| M13.3 | MySQL/MariaDB/SQLite transactional insert/update/delete and exact typed pre/post checks; MongoDB atomic whole-document value/type guards; Redis atomic binary DUMP and absolute-expiry CAS; manual-review ClickHouse plan |
| M13.4 | Batch queue, encrypted named presets CRUD, streaming full JSONL difference-plan export without overwrite, per-object progress, metadata-only encrypted history, cancellation and uncertain-after-interruption state |
| M13.5 | Six local engine fixtures, regression/desktop UI tests and actual Linux upgrade from the published v1.1.0; final exact-candidate remote/release gate pending |

### Execution and safety boundaries

- Compare results are scoped to the owning window; the renderer cannot submit
  arbitrary row values or commands for apply. Plans select only stored
  differences. IDs and operation categories are validated and plan tokens
  expire after ten minutes. Plans and all selected comparisons are consumed
  on apply, including failure/cancellation. Always recompare to reconcile.
- Relational automatic synchronization requires matching actual primary keys,
  ordinary supported tables and no target trigger or incoming/outgoing
  foreign-key dependency. Each target object is one transaction; rows are
  re-read under the appropriate target lock, written with bound values and
  checked before commit. Duplicate/unique errors or stale records roll back
  the object. A source read-only snapshot is established again at execution;
  source and target are not a distributed atomic transaction.
- Standalone MongoDB uses raw BSON from the comparison, re-reads before writes,
  and uses a simple-collation whole-document predicate with recursive BSON type
  checks and decimal string guards. Unsupported BSON representations (including
  ambiguous floating-point zero/NaN, certain legacy/special types and oversized
  or excessively complex predicates) require manual review; all selected Mongo
  documents are preflighted before that object's first write. External DDL
  is not atomically locked across commands: use a quiescent schema.
- Standalone Redis compares native serialized DUMP values; TTL-only differences
  are intentionally excluded from comparison equality. For selected writes,
  a fixed Lua command verifies existing DUMP and absolute expiry atomically and
  preserves the source absolute expiration on RESTORE. Server time skew,
  incompatible RDB formats and changing/expired keys can cause safe refusal.
- ClickHouse ordinary MergeTree does not enforce unique comparison keys or
  provide a general atomic per-row optimistic compare-and-swap. Automatic
  mutation is deliberately disabled, including insert: the full JSONL review
  plan is exported for operator-controlled application. This is a scope
  limitation, not a successful ClickHouse write-back test.
- Batch plans reject overlapping physical target/source scopes, including
  connection aliases. Previously committed objects and acknowledged
  nontransactional writes do not roll back on a later conflict. A write
  acknowledgement lost in flight is uncertain, not success; interrupted
  running tasks are marked uncertain after restart. History contains metadata
  and counts, not record payloads; periodic acknowledged counts can lag after
  an abrupt process crash. There is no automatic replay or cross-server atomic
  commit.
- The full export is an explicit, potentially sensitive JSONL review artifact,
  with typed record values and raw BSON where present. It is not an executable
  script, and the application never auto-imports it. Output is staged privately
  and atomically published without overwriting an existing file. Persistent
  presets store connection references/object scope only (encrypted at rest);
  they do not include credentials or saved comparison records.
- Work is bounded by record/batch memory and disk space, not an overall
  record limit. Up to 500 explicitly queued objects and up to 20,000 explicit
  difference IDs per selection are metadata/IPC guardrails; selecting all
  records of explicit kinds avoids the ID limit. Synchronization currently
  uses record-level round trips, not bulk CDC or continuous replication.

### Additional real local acceptance

- MySQL 8.0.46, MariaDB 10.11.14, MongoDB 8.0.12 and Redis 7.0.15:
  native comparison, changed-target rejection, guarded selected
  insert/update/delete and recompare to zero differences.
- SQLite: real multi-object insert/update/delete, full review export,
  no-clobber, consumed plans, owner/physical-alias checks, source and target
  stale conflicts, transactional rollback, partial batch and interrupted
  journal recovery. The earlier 100,001-record-per-side comparison passed.
- ClickHouse 25.8.33.6: exact comparison, complete manual-review plan
  (including typed decimal and operation selection), automatic-write refusal.
- Three M13 browser UI cases passed: read-only comparison; selected row
  plan/export/apply/history; multi-object queue/preset/plan invalidation.
- Actual published Linux v1.1.0 DEB SHA-256 verified, built v1.2.0 DEB installed
  over the private prefix; preferences, encrypted connections, saved query,
  recovery draft, SQLite data, prior M12 migration template and new M13
  comparison/preset across restart verified. A packaged-worker dependency
  regression was detected and fixed by extracting dependency-free scalar
  and synchronization codecs. Only built-in modules are imported by the
  unpacked SQLite worker. The revised packaged upgrade passed.
- Final CI now runs all 33 exact-candidate gates (4 integrated/native,
  15 compatibility/upgrade, 7 M12, 7 M13), plus PR macOS ad-hoc smoke.
  No skipped workflow counts as release acceptance. Preserve v1.1.0
  until the exact v1.2.0 master release SHA passes and all eight
  release assets are verified.

Final local regression: 210 unit tests passed, 11 environment-gated
integration tests skipped, zero failures; five focused UI tests passed
(including toolbar and native-title-bar regressions). Production build,
TypeScript application/fixture checks, workflow YAML/shell validation,
and the corrected packaged Linux upgrade passed.

### Final CI lifecycle correction

Candidate bf28868 passed 33 of 34 PR jobs: M11 15/15 (including native
v1.1.0 upgrades), M12 7/7, integrated/native 4/4, macOS ad-hoc 1/1,
and M13 server comparison/synchronization 6/6. The M13 SQLite job
completed the 100,001-record-per-side comparison but failed during
immediate restart after a failed null-key comparison. See
[failed job](https://github.com/xzcode/ex-db/actions/runs/46364555586/job/141667103967).
The failure was an observable state race: the job reported a terminal
state before its SQLite workers had closed and the owner became idle.
The service now publishes the outcome only after endpoint and scratch
cleanup, with no asynchronous gap before the final batch becomes idle.
Export completion likewise awaits the busy-state transition.

A new real SQLite subprocess regression deliberately holds exit
callbacks. It reproduced the failure on bf28868 and passes with the
fix, covering duplicate/null keys, physical aliases, cancellation,
success, immediate restart and mixed batches. The original full
large-table and guarded synchronization fixtures also passed locally
on Node 22.23.5 (the failed CI runner's version); the exact
100,001-record-per-side comparison took 11,948 ms on that local run.
No tests or release gates were relaxed; the new regression runs in the
existing M13 SQLite CI job. The corrected commit requires fresh remote
acceptance before merge or publication.
