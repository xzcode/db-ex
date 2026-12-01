# DB EX v1.2.1 — Administration interface and EX Brand V1.0

- Connected profiles no longer show a redundant Connect action. New database
  and Refresh databases appear directly in the connection menu. The complete
  color palette opens in a second-level menu; the primary menu shows the
  current color. Database-list refresh preserves existing object caches.
- MySQL/MariaDB database creation supports actual server character sets
  and matching collations, server defaults, and DDL preview.
- New table/collection actions are available directly on database and
  object-list entry points. The table designer supports common typed fields,
  key options, defaults, supported engines/encoding and preview for MySQL,
  MariaDB, SQLite and ClickHouse. MongoDB creates ordinary collections.
- Uses the approved, pinned EX Brand V1.0 logo throughout the application
  and native packaging. Previous v1.2.0 release assets remain unchanged.

This patch preserves the existing M13 comparison/synchronization scope,
including ClickHouse manual-review-only synchronization. Advanced DDL still
uses the SQL editor. Redis and SQLite do not have server-level Create
Database; ClickHouse database administration is not extended by this patch.
M14 automatic task execution is not included.

Verify the appropriate installer checksum. The packaged upgrade baseline
is the public v1.2.0. macOS ARM64 is ad-hoc signed, not notarized; Windows
x64 is not commercially signed. Five native installers and three SHA-256
manifests are published only after all 39 master acceptance jobs pass.

See [implementation and scope](ADMIN_CREATE.md).
