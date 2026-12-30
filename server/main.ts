import { buildApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { Database } from "./db.ts";

const config = loadConfig();
const db = new Database(config.databasePath);
const app = await buildApp({ db, timezone: config.timezone, cookieSecure: config.cookieSecure, trustProxy: config.trustProxy, logger: true });

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await app.close();
  db.close();
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

await app.listen({ host: config.host, port: config.port });
