// Every test runs the real app with its own in-memory database, so tests never affect each other.
import { buildApp } from "../server/app.ts";
import { Database } from "../server/db.ts";
import { hashPassword } from "../server/passwords.ts";
import { fillDemo } from "../scripts/demo.ts";

/** Starts an app on a free port, empty or with demo data. */
export async function startServer(demo: boolean) {
  const db = new Database(":memory:");
  if (demo) {
    const hash = await hashPassword("demo-password-1", 2 ** 10);
    db.run("INSERT INTO organisation (id, name) VALUES (1, 'Klinik am Park')");
    for (const role of ["admin", "technician", "staff"]) db.run("INSERT INTO users (email, name, role, password_hash) VALUES (?, ?, ?, ?)", `${role}@example.com`, `Demo ${role}`, role, hash);
    fillDemo(db, 60);
  }
  const app = await buildApp({ db, timezone: "Europe/Berlin", cookieSecure: false, passwordCost: 2 ** 10, loginLimit: 1000 });
  const url = await app.listen({ host: "127.0.0.1", port: 0 });
  return { url, stop: async () => { await app.close(); db.close(); } };
}
