// Export RolePort's local PGlite database to a read-only SQLite snapshot, for viewing in any SQLite tool.
//   node scripts/export-sqlite.mjs [out.sqlite]
// It copies .data/pglite (or $PGLITE_DIR) to a temp folder first, so a running dev server is never touched.
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PGlite } from "@electric-sql/pglite";

const source = resolve(process.env.PGLITE_DIR ?? ".data/pglite");
const out = resolve(process.argv[2] ?? ".data/roleport-export.sqlite");
if (!existsSync(source)) throw new Error(`No PGlite database at ${source}`);

const copy = mkdtempSync(join(tmpdir(), "roleport-export-"));
cpSync(source, copy, { recursive: true });
rmSync(out, { force: true });

const pg = new PGlite(copy);
const sqlite = new DatabaseSync(out);

const sqliteType = (t) =>
  /int|serial/.test(t) ? "INTEGER" : /numeric|real|double|decimal/.test(t) ? "REAL" : t === "boolean" ? "INTEGER" : t === "bytea" ? "BLOB" : "TEXT";
const q = (name) => `"${name.replaceAll('"', '""')}"`;
const toSqlite = (v) => {
  if (v === null || v === undefined) return null;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "bigint") return Number(v);
  if (v instanceof Date) return v.toISOString();
  if (v instanceof Uint8Array) return v;
  if (typeof v === "object") return JSON.stringify(v);
  return v;
};

try {
  const { rows: tables } = await pg.query(
    `select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name`,
  );
  for (const { table_name: table } of tables) {
    const { rows: cols } = await pg.query(
      `select column_name, data_type, is_nullable from information_schema.columns where table_schema = 'public' and table_name = $1 order by ordinal_position`,
      [table],
    );
    const { rows: pks } = await pg.query(
      `select a.attname as name from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
       where i.indrelid = $1::regclass and i.indisprimary order by array_position(i.indkey, a.attnum)`,
      [`public.${q(table)}`],
    );
    const defs = cols.map((c) => `${q(c.column_name)} ${sqliteType(c.data_type)}${c.is_nullable === "NO" ? " NOT NULL" : ""}`);
    if (pks.length) defs.push(`PRIMARY KEY (${pks.map((p) => q(p.name)).join(", ")})`);
    sqlite.exec(`CREATE TABLE ${q(table)} (${defs.join(", ")})`);

    const { rows } = await pg.query(`select * from public.${q(table)}`);
    const names = cols.map((c) => c.column_name);
    const insert = sqlite.prepare(`INSERT INTO ${q(table)} (${names.map(q).join(", ")}) VALUES (${names.map(() => "?").join(", ")})`);
    sqlite.exec("BEGIN");
    for (const row of rows) insert.run(...names.map((n) => toSqlite(row[n])));
    sqlite.exec("COMMIT");
    console.log(`${table}: ${rows.length} rows`);
  }
  console.log(`\nWrote ${out}`);
} finally {
  sqlite.close();
  await pg.close().catch(() => {});
  rmSync(copy, { recursive: true, force: true });
}
