# DB EX v1.2.0 — Data comparison and incremental synchronization

DB EX is a local-first desktop database workspace for MySQL, MariaDB,
MongoDB, Redis, SQLite and ClickHouse.

## New features

- Compare selected tables/collections or Redis Key patterns across saved
  connections. Typed primary keys, explicit comparison keys, original BSON,
  binary values and exact numeric values are retained. Review source-only,
  target-only, changed and matching counts; inspect differences side by side.
- Queue multiple objects and create an immutable difference synchronization
  plan. Explicitly select insert, update or deletion and selected records
  or all differences of the chosen types. Comparison never performs writes.
- Guarded incremental synchronization for supported ordinary MySQL, MariaDB
  and SQLite tables (transaction per target object), standalone MongoDB
  (typed document CAS) and standalone Redis (native payload and expiry CAS).
- Encrypted named comparison presets, task history, cancellation, precise
  partial/uncertain states, and streaming no-overwrite JSONL review export.
- ClickHouse comparison and manual-review difference-plan export.

## Compatibility and installation

Publication requires all 33 integrated/native, upgrade/compatibility,
M12 and M13 acceptance jobs on the exact master release commit. Native
upgrade baseline is the actual published v1.1.0. Five native installers
and three SHA-256 checksum files are verified before publication.

- macOS ARM64: DMG and ZIP (ad-hoc signed, not notarized).
- Windows x64: NSIS EXE (not commercially signed).
- Linux x64: DEB and AppImage.

Back up important settings and database data, close DB EX and verify the
installer checksum. Retain the user-data directory. Linux native upgrade
tests extract the DEB into a private prefix rather than modifying the OS
package database.

## Scope and limitations

ClickHouse automatic row mutation is deliberately not supported because
there is no general atomic unique-row compare-and-swap. Other engines
restrict synchronization to supported ordinary schemas and native types.
Redis comparison excludes TTL-only differences and uses native serialization
rather than semantic equality of every unordered structure. MongoDB special
or ambiguous BSON values may require manual review. Recompare before every
new write plan, especially after a failed or uncertain task. Independent
database snapshots are not a distributed transaction. Prior committed
objects or acknowledged nontransactional writes cannot be automatically
rolled back. Review exports contain full record values; protect them.
Continuous replication/CDC and scheduling are not included in M13.

See [M13 implementation and acceptance](M13_DATA_COMPARE.md) and
[M12 migration](M12_MIGRATION.md).
