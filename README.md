# nocobase-plugin-data-source-external-postgres-open

Open-source (MIT) **External PostgreSQL data source** plugin for [NocoBase](https://github.com/nocobase/nocobase) v2.

Connects an existing PostgreSQL database to NocoBase as an external data source. NocoBase reads tables and views from the database and exposes them as collections — usable in pages, blocks, workflows, permissions and the HTTP API — **without ever modifying the external schema**.

Drop-in open alternative to the commercial `@nocobase/plugin-data-source-external-postgres` (Standard Edition).

## Features

- **Automatic introspection** — tables and views are discovered via `information_schema`, including primary keys, auto-increment columns and nullability
- **Type mapping** — PostgreSQL types map to NocoBase field types (`jsonb` → `json`, `numeric` → `decimal`, `timestamptz` → `date`, …) and UI field interfaces
- **Full CRUD** — read, create, update, delete work over the external connection
- **Views supported** — read-only collections backed by PG views
- **Filtering, pagination, sorting** — standard NocoBase collection behavior
- **Schema safety** — the plugin never runs `sync` against the external database; the legacy schema stays owned by its original system
- **RBAC included** — each data source carries its own ACL, managed from NocoBase's role editor

## Quick install (prebuilt)

No build required — download the release tarball and drop it into `storage/plugins/`:

```bash
cd your-nocobase-app
curl -L -o pg-open.tar.gz https://github.com/erdemsarigh/nocobase-plugin-data-source-external-postgres-open/releases/download/v0.1.0/nocobase-plugin-data-source-external-postgres-open-v0.1.0.tar.gz
tar -xzf pg-open.tar.gz -C storage/plugins/
yarn pm enable @erdemsarigh/plugin-data-source-external-postgres-open
```

## Requirements

- NocoBase 2.x
- PostgreSQL 10+ (target database)

## Installation

### From a NocoBase app created with `create-nocobase-app` (recommended)

```bash
# inside the app root
yarn add <this-repo-as-tarball-or-git-url>
yarn pm add nocobase-plugin-data-source-external-postgres-open
yarn pm enable nocobase-plugin-data-source-external-postgres-open
```

### From source (development app)

```bash
cd packages/plugins/@yourorg
git clone <this repo> plugin-data-source-external-postgres-open
cd .. && yarn install
yarn build @yourorg/plugin-data-source-external-postgres-open
yarn pm add @yourorg/plugin-data-source-external-postgres-open
yarn pm enable @yourorg/plugin-data-source-external-postgres-open
```

> Tip: add `@yourorg/plugin-` to `PLUGIN_PACKAGE_PREFIX` in `.env` so the CLI resolves scoped plugin packages.

## Usage

1. In NocoBase admin, open **Data source management → Add new** (or call the API directly, see below).
2. Provide connection settings:

```json
{
  "key": "legacy_pg",
  "type": "external-postgres-open",
  "displayName": "Legacy PostgreSQL",
  "options": {
    "collectionManager": {
      "host": "127.0.0.1",
      "port": 5432,
      "database": "legacy",
      "username": "postgres",
      "password": "secret"
    },
    "dialect": "postgres"
  }
}
```

3. Collections appear automatically. Query them with the `x-data-source` header:

```bash
curl -H "Authorization: Bearer <token>" \
     -H "x-data-source: legacy_pg" \
     "https://your-nocobase/api/customers?pageSize=10"
```

### Notes

- External data source requests use the **`x-data-source: <key>`** header with the normal `/api/<collection>` path.
- Introspected collections set `timestamps: false` and `filterTargetKey: '<pk>'` so legacy tables without NocoBase's injected columns work for create/update/delete.
- Only relation fields can be added from NocoBase; column types are read-only by design.
- Secrets in `options` can reference NocoBase [environment variables and secrets](`{{ $env.XXX }}` templates) instead of plain text.

## Verified

End-to-end tested against NocoBase 2.2.59 + PostgreSQL 16 (Docker):

- introspection of 2 tables + 1 view
- list / filter / create / update / delete via API
- anonymous request → 401 (RBAC enforced)

## License

MIT — see [LICENSE](LICENSE).

NocoBase itself is dual-licensed (AGPL-3.0 / commercial); this plugin only depends on its public extension APIs (`DataSourceManager.registerDataSourceType`, `DataSource`, `SequelizeCollectionManager`) and contains no NocoBase source code.
