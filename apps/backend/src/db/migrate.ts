import { migrate } from "drizzle-orm/node-postgres/migrator";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import { db } from "./client.js";

export async function runMigrations(): Promise<void> {
  const migrationsFolder = join(dirname(fileURLToPath(import.meta.url)), "migrations");
  await migrate(db, { migrationsFolder });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runMigrations()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
