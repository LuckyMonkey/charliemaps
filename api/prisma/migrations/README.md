# Prisma migration boundary

CharlieMaps already has an applied SQL migration history in `../db/migrations`.
This Prisma schema is a typed, read-safe contract for the existing PostgreSQL/PostGIS
tables. It is not permission to run a production migration.

The PostGIS geography columns are intentionally represented as `Unsupported(...)`.
Spatial reads and writes continue through the existing SQL/PostGIS layer until a
development database proves an equivalent Prisma/raw-SQL contract.

Before the first migration is created, use a disposable PostgreSQL/PostGIS database,
run the existing SQL migrations, run `prisma db pull` or validate this contract, and
review the generated SQL. Never run `prisma migrate deploy` against production from
this repository without a reviewed migration and backup evidence.
