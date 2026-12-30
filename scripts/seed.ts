// Fills an empty installation with invented demo data: npm run seed
import { loadConfig } from "../server/config.ts";
import { Database } from "../server/db.ts";
import { hashPassword } from "../server/passwords.ts";
import { fillDemo } from "./demo.ts";

const db = new Database(loadConfig().databasePath);
if (db.get("SELECT 1 FROM organisation")) throw new Error("This installation already has data. The demo only works on an empty one.");
const password = "demo-password-1";
const hash = await hashPassword(password);
db.run("INSERT INTO organisation (id, name) VALUES (1, 'Klinik am Park (demo)')");
for (const [name, role] of [["Alex Admin", "admin"], ["Toni Technician", "technician"], ["Sam Staff", "staff"]] as const) {
  db.run("INSERT INTO users (email, name, role, password_hash) VALUES (?, ?, ?, ?)", `${role}@example.com`, name, role, hash);
}
fillDemo(db, 120);
db.close();
console.log(`Demo ready. Sign in as admin@example.com, technician@example.com or staff@example.com with the password ${password}`);
