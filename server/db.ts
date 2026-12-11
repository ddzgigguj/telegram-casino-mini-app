import { Pool, neonConfig } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-serverless';
import ws from "ws";
import fs from "node:fs";
import path from "node:path";
import * as schema from "@shared/schema";

neonConfig.webSocketConstructor = ws;

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

export const pool = new Pool({ connectionString: process.env.DATABASE_URL });
export const db = drizzle({ client: pool, schema });

/**
 * Applies SQL migrations from ./migrations in file-name order, once each.
 * Run `npm run db:push` first on an empty database so the base tables exist.
 * Errors are not swallowed: a failed migration stops the server start.
 */
export async function runMigrations(): Promise<void> {
  const dir = path.resolve(process.cwd(), "migrations");
  if (!fs.existsSync(dir)) return;

  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_migrations (
      name text PRIMARY KEY,
      applied_at timestamp DEFAULT now()
    )
  `);

  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    const { rows } = await pool.query("SELECT 1 FROM app_migrations WHERE name = $1", [file]);
    if (rows.length > 0) continue;

    const sqlText = fs.readFileSync(path.join(dir, file), "utf-8");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(sqlText);
      await client.query("INSERT INTO app_migrations (name) VALUES ($1)", [file]);
      await client.query("COMMIT");
      console.log(`[migrations] applied ${file}`);
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      console.error(`[migrations] failed on ${file}. Did you run "npm run db:push" first?`);
      throw error;
    } finally {
      client.release();
    }
  }
}
