# EX DB v1.2.5 — Connection workspace and MongoDB data transfer

Development candidate, not a published release.

- Root connection context menu: New Connection, Close All Connections,
  Manage Connections, New Group and Refresh. The manager is a searchable
  table with existing connection, edit, group, import/export and delete
  operations. Empty group folders are persisted locally and can be removed.
  Closing connections retains the existing unsaved-query and transaction checks.
- New Classic light theme, independent from the existing themes, with neutral
  gray sidebar and tabs, white workspace, subtle row stripes and blue selection.
- MySQL/MariaDB to MongoDB direct native streaming in the Data Transfer wizard:
  automatic same-name collection and column mapping, optional explicit
  destination names/fields, missing destination database/collection creation,
  supported BSON type conversion without silent precision loss. Single SQL
  primary key is also mapped to _id when no source _id exists. SQL index,
  foreign-key and trigger definitions are not reproduced as MongoDB structures.
- MongoDB migration uses the regular verified connection routing instead of
  rejecting URI/discovery configuration. Data-only copying permits different
  indexes and validators; the target retains/enforces its own structure.
  For new collections, recognized validators and index options can be copied.
  Native BSON uses bounded batches and supports documents up to the server's
  16 MiB document limit. No implicit deletion or bypass of validation.
- Replica-set and mongos topology handling is implemented but each topology
  needs actual fixture acceptance. A stable cluster identity and collection
  UUID are used where available; preview is revalidated before writing.
  Special collections (capped, clustered, GridFS, views, time-series) and
  unsupported index/options remain outside automatic structure migration.
  Existing data-copy policies are append or _id upsert; destructive replace
  and skip-on-conflict are not enabled for MongoDB in this candidate.
  Object-selection and metadata bounds remain; no fixed row-count cap.
  Task progress, cancellation and acknowledged-batch tracking reuse M12.
  Cross-database drag/drop and richer per-record error reporting are not
  implemented in this candidate.

Validation: isolated real SQL/MongoDB fixture verifies exact unsigned BIGINT,
DECIMAL, binary, Unicode and NULL; new DB/collection, explicit mapped upsert,
URI source, different target validator/index, 5 MiB exact BSON, validator/TTL
creation and alias self-copy protection. Full remote CI and actual native
packages are required before release. The v1.2.4-only rename upgrade
exception is not carried forward.
