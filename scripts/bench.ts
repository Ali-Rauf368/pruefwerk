// Measures API response times with a large register: npm run bench [devices]
import { buildApp } from "../server/app.ts";
import { Database } from "../server/db.ts";
import { addDays } from "../shared/dates.ts";
import { fillDemo } from "./demo.ts";

const size = Number(process.argv[2] ?? 10_000);
const db = new Database(":memory:");
const app = await buildApp({ db, timezone: "Europe/Berlin", cookieSecure: false, passwordCost: 2 ** 10 });
const setup = await app.inject({ method: "POST", url: "/api/setup", payload: { organisation: "Bench", name: "B", email: "b@example.com", password: "benchmark password" } });
const cookie = `session=${setup.cookies[0]!.value}`;
fillDemo(db, size);

for (const url of ["/dashboard", "/devices", `/devices?page=${Math.floor(size / 25)}`, "/devices?q=pump%203", "/devices?due=overdue", "/devices/500", "/faults", "/export/devices",
  `/export/inspections?from=${addDays("2026-12-30", -365)}&to=2026-12-30`]) {
  const times: number[] = [];
  for (let i = 0; i < 40; i++) {
    const start = performance.now();
    const r = await app.inject({ url: `/api${url}`, headers: { cookie } });
    if (r.statusCode !== 200) throw new Error(`${url}: ${r.body}`);
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  console.log(`${url.padEnd(62)} median ${times[20]!.toFixed(1).padStart(6)} ms   slowest ${times.at(-1)!.toFixed(1).padStart(6)} ms`);
}
await app.close();
