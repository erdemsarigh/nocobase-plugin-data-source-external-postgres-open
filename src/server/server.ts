import { DataSource } from '@nocobase/data-source-manager';
import { SequelizeCollectionManager } from '@nocobase/data-source-manager';
import { Plugin } from '@nocobase/server';
import pg from 'pg';

/**
 * External PostgreSQL DataSource.
 *
 * Introspects tables/views from an existing PostgreSQL database and exposes
 * them as read/write collections. Schema is NOT managed by NocoBase.
 */
export class ExternalPostgresDataSource extends DataSource {
  static async testConnection(options: any): Promise<boolean> {
    const { Sequelize } = await import('sequelize');
    const { collectionManager, ...rest } = options || {};
    const sequelize = new Sequelize({
      ...collectionManager,
      ...rest,
      dialect: 'postgres',
      logging: false,
    });
    try {
      await sequelize.authenticate();
      return true;
    } finally {
      await sequelize.close();
    }
  }

  async load(options: any = {}) {
    const cm = this.collectionManager as SequelizeCollectionManager;
    const db = cm.db;

    // Introspect tables & views from the external PG database
    const introspected = await this.introspect();
    console.log(`[ext-pg-open] load(): introspected ${introspected.length} tables:`, introspected.map((i) => i.name).join(','));

    for (const item of introspected) {
      if (db.hasCollection(item.name)) continue;
      // addCollection via config; introspected => read-only schema, no sync
      db.collection({
        ...item,
        introspected: true,
        from: 'db2cm',
        sync: false, // never touch external schema
      } as any);
    }

    // Load locally configured collections (metadata stored in main DB by
    // data-source-manager: dataSourcesCollections / dataSourcesFields)
    const localData = options.localData;
    if (localData?.collections?.length) {
      for (const item of localData.collections) {
        if (db.hasCollection(item.name)) continue;
        db.collection(item);
      }
    }

    await db.sequelize.authenticate();
  }

  /**
   * Query information_schema for tables+views in search_path schemas.
   * Returns NocoBase collection options w/ field type mapping.
   */
  async introspect(): Promise<any[]> {
    const cm = this.collectionManager as SequelizeCollectionManager;
    const sequelize = cm.db.sequelize;
    const rows = await sequelize.query(
      `SELECT c.table_schema, c.table_name, c.table_type
         FROM information_schema.tables c
        WHERE c.table_type IN ('BASE TABLE', 'VIEW')
          AND c.table_schema NOT IN ('pg_catalog', 'information_schema')
        ORDER BY c.table_schema, c.table_name`,
      { type: (await import('sequelize')).QueryTypes.SELECT },
    );

    const result: any[] = [];
    for (const row of rows as any[]) {
      const name = row.table_schema === 'public'
        ? row.table_name
        : `${row.table_schema}_${row.table_name}`;
      const columns = await sequelize.query(
        `SELECT column_name, data_type, is_nullable, column_default
           FROM information_schema.columns
          WHERE table_schema = :schema AND table_name = :table
          ORDER BY ordinal_position`,
        {
          replacements: { schema: row.table_schema, table: row.table_name },
          type: (await import('sequelize')).QueryTypes.SELECT,
        },
      );

      // Real PK detection from information_schema.key_column_usage
      const pkCols = await sequelize.query(
        `SELECT kcu.column_name
           FROM information_schema.table_constraints tc
           JOIN information_schema.key_column_usage kcu
             ON tc.constraint_name = kcu.constraint_name
            AND tc.table_schema = kcu.table_schema
          WHERE tc.constraint_type = 'PRIMARY KEY'
            AND tc.table_schema = :schema AND tc.table_name = :table`,
        {
          replacements: { schema: row.table_schema, table: row.table_name },
          type: (await import('sequelize')).QueryTypes.SELECT,
        },
      );
      const pkNames = new Set((pkCols as any[]).map((c: any) => c.column_name));

      const fields: any[] = [];

      // fallback: introspect real PK below; for now detect from columns
      const colFields = (columns as any[]).map((col: any) => ({
        name: col.column_name,
        type: mapPgType(col.data_type),
        interface: mapInterface(col.data_type),
        allowNull: col.is_nullable === 'YES',
        isPrimaryKey: pkNames.has(col.column_name),
        autoIncrement: !!col.column_default && col.column_default.includes('nextval'),
        // use the real column name — NocoBase injects createdAt/updatedAt by default
        // which don't exist in legacy tables
        field: col.column_name,
        rawType: col.data_type,
      }));

      result.push({
        name,
        title: name,
        tableName: row.table_name,
        schema: row.table_schema,
        source: undefined,
        fields: [...fields, ...colFields],
        view: row.table_type === 'VIEW',
        // legacy tables have no NocoBase injected timestamps
        timestamps: false,
        autoGenId: false,
        // Sequelize model can't resolve PK from introspected defs; tell
        // NocoBase explicitly which field to use for filterByTk (update/delete)
        filterTargetKey: pkNames.size === 1 ? [...pkNames][0] : undefined,
      });
    }
    return result;
  }

  createCollectionManager(options: any = {}) {
    // SequelizeCollectionManager passes its options straight to `new Database(options)`,
    // so connection params must be at the top level, with dialect forced to postgres.
    const { collectionManager, ...rest } = options;
    console.log('[ext-pg-open] createCollectionManager options keys:', Object.keys(options || {}));
    console.log('[ext-pg-open] resolved:', JSON.stringify({ ...collectionManager, ...rest, dialect: 'postgres', sync: false }).slice(0, 300));
    return new SequelizeCollectionManager({
      ...collectionManager,
      ...rest,
      dialect: 'postgres',
      // never run schema sync against an external database
      sync: false,
    });
  }
}

function mapPgType(dataType: string): string {
  const map: Record<string, string> = {
    'integer': 'integer',
    'smallint': 'integer',
    'bigint': 'bigInt',
    'character varying': 'string',
    'character': 'string',
    'text': 'text',
    'boolean': 'boolean',
    'real': 'float',
    'double precision': 'double',
    'numeric': 'decimal',
    'date': 'date',
    'timestamp without time zone': 'date',
    'timestamp with time zone': 'date',
    'json': 'json',
    'jsonb': 'json',
    'uuid': 'uuid',
    'bytea': 'binary',
  };
  return map[dataType] || 'string';
}

function mapInterface(dataType: string): string {
  const map: Record<string, string> = {
    'integer': 'integer',
    'smallint': 'integer',
    'bigint': 'integer',
    'character varying': 'input',
    'character': 'input',
    'text': 'textarea',
    'boolean': 'checkbox',
    'real': 'number',
    'double precision': 'number',
    'numeric': 'number',
    'date': 'datetime',
    'timestamp without time zone': 'datetime',
    'timestamp with time zone': 'datetime',
    'json': 'json',
    'jsonb': 'json',
    'uuid': 'input',
  };
  return map[dataType] || 'input';
}

export class PluginExternalPostgresOpenServer extends Plugin {
  async load() {
    this.app.dataSourceManager.registerDataSourceType(
      'external-postgres-open',
      ExternalPostgresDataSource,
    );
    // Force-load any existing external-postgres-open data sources on app start
    // (handles the case where cross-process sync messages are unavailable).
    try {
      const repo = this.app.db.getRepository('dataSources');
      const rows = await repo.find({
        filter: { type: 'external-postgres-open' },
      });
      for (const model of rows) {
        if (model.get('key') && !this.app.dataSourceManager.dataSources.has(model.get('key'))) {
          console.log(`[ext-pg-open] startup: loading data source ${model.get('key')}`);
          await model.loadIntoApplication({ app: this.app, loadAtAfterStart: true });
        }
      }
    } catch (e) {
      this.log.warn(`startup data source load skipped: ${e.message}`);
    }
    this.log.info('external-postgres-open data source type registered');
  }
}

export default PluginExternalPostgresOpenServer;
