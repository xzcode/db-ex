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
