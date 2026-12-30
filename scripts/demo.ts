import type { Database } from "../server/db.ts";
import { Devices } from "../server/devices.ts";
import { addDays, addMonths, localDate } from "../shared/dates.ts";
import type { Kind, Plan } from "../shared/types.ts";

const LOCATIONS = ["Emergency room", "Intensive care", "Station 1", "Station 2", "Station 3", "Operating theatre", "Laboratory", "Storage"];
const TYPES: [name: string, maker: string, model: string, plans: [Kind, number][]][] = [
  ["Infusion pump", "Medivolt", "Flow 200", [["STK", 24], ["DGUV", 12]]],
  ["Patient monitor", "Corvita", "View 7", [["STK", 24], ["MTK", 24]]],
  ["Defibrillator", "Corvita", "Pulse One", [["STK", 12]]],
  ["Blood pressure monitor", "Tenso", "T10", [["MTK", 24]]],
  ["Hospital bed", "Liegenwerk", "Comfort 3", [["DGUV", 12], ["service", 24]]],
  ["Ventilator", "Aeris", "Breathe X", [["STK", 12], ["service", 6]]],
  ["Ear thermometer", "Tenso", "Ear 2", [["MTK", 12]]],
  ["Patient lift", "Liegenwerk", "Lift 180", [["DGUV", 12]]],
];
const FAULTS: [string, "safety" | "limited" | "minor"][] = [["Alarm stays silent", "safety"], ["Battery lasts only a few minutes", "limited"], ["Wheel squeaks", "minor"], ["Display flickers", "limited"]];

/** Fills the database with invented devices. The same number always gives the same data. */
export function fillDemo(db: Database, count: number) {
  const devices = new Devices(db);
  const now = Date.now();
  const actor = { userId: 1, now, today: localDate(now, "Europe/Berlin") };
  let seed = 7;
  const random = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  db.transaction(() => {
    const locations = LOCATIONS.map((name) => db.run("INSERT INTO locations (name) VALUES (?)", name).id);
    for (let i = 1; i <= count; i++) {
      const [name, manufacturer, model, kinds] = TYPES[random(TYPES.length)]!;
      const plans: Plan[] = kinds.map(([kind, intervalMonths]) => ({ kind, intervalMonths, nextDueOn: addDays(actor.today, random(intervalMonths * 30) - 12) }));
      const id = devices.insert({
        inventoryNo: `MG-${String(i).padStart(5, "0")}`, name, manufacturer, model, serial: `SN${100000 + random(900000)}`,
        locationId: locations[random(locations.length)]!, purchasedOn: addDays(actor.today, -900 - random(2000)), notes: "",
      }, plans, actor);
      for (const p of plans) {
        const performedOn = addMonths(p.nextDueOn, -p.intervalMonths);
        if (performedOn <= actor.today) db.run("INSERT INTO inspections (device_id, kind, performed_on, passed, note, user_id) VALUES (?, ?, ?, 1, '', 1)", id, p.kind, performedOn);
      }
    }
  });
  for (let i = 0; i < Math.ceil(count / 15); i++) {
    const [title, severity] = FAULTS[i % FAULTS.length]!;
    devices.reportFault(1 + random(count), { title, description: "", severity }, { ...actor, now: now - random(20 * 86_400_000) });
  }
}
