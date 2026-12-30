import { z } from "zod";
import { parseCsv, toCsv } from "../shared/csv.ts";
import { KINDS, type ImportResult, type Kind, type Plan } from "../shared/types.ts";
import type { Actor, Devices } from "./devices.ts";
import { HttpError } from "./errors.ts";
import { deviceFields } from "./schemas.ts";

const MAX_ROWS = 5000;
const BASE = ["inventory_no", "name", "manufacturer", "model", "serial", "location", "purchased_on", "notes"] as const;
const PLAN_COLUMNS = KINDS.flatMap((k) => [`${k.toLowerCase()}_months`, `${k.toLowerCase()}_due`]);
const COLUMNS = [...BASE, ...PLAN_COLUMNS];
const importRow = deviceFields.omit({ locationId: true });

/** Accepts 2027-03-01 and the German 01.03.2027. */
const toIso = (text: string) => text.replace(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/, (_, d: string, m: string, y: string) => `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`);

export function importDevices(devices: Devices, text: string, commit: boolean, actor: Actor): ImportResult {
  let rows: string[][];
  try { rows = parseCsv(text); } catch (error) { throw new HttpError(400, (error as Error).message); }
  const header = (rows.shift() ?? []).map((h) => h.trim().toLowerCase());
  const missing = ["inventory_no", "name", "location"].filter((c) => !header.includes(c));
  if (missing.length) throw new HttpError(400, `Missing column: ${missing.join(", ")}`);
  const unknown = header.filter((h) => h && h !== "status" && !COLUMNS.includes(h));
  if (unknown.length) throw new HttpError(400, `Unknown column: ${unknown.join(", ")}`);
  if (rows.length > MAX_ROWS) throw new HttpError(400, `A file can have up to ${MAX_ROWS} devices`);

  const { db } = devices;
  const errors: ImportResult["errors"] = [];
  const seen = new Set(db.all<{ n: string }>("SELECT lower(inventory_no) AS n FROM devices").map((r) => r.n));
  const parsed = rows.flatMap((cells, index) => {
    const row = index + 2;
    const value = (column: string) => (cells[header.indexOf(column)] ?? "").trim();
    const fail = (message: string) => { errors.push({ row, message }); return []; };
    const fields = importRow.safeParse({
      inventoryNo: value("inventory_no"), name: value("name"), manufacturer: value("manufacturer"), model: value("model"),
      serial: value("serial"), purchasedOn: toIso(value("purchased_on")) || null, notes: value("notes"),
    });
    if (!fields.success) return fail(fields.error.issues[0]!.message);
    const location = value("location");
    if (!location || location.length > 80) return fail("Enter a location of up to 80 characters");
    const plans: Plan[] = [];
    for (const kind of KINDS) {
      const months = value(`${kind.toLowerCase()}_months`), due = toIso(value(`${kind.toLowerCase()}_due`));
      if (!months && !due) continue;
      const interval = z.coerce.number().int().min(1).max(120).safeParse(months || undefined);
      if (!interval.success || !z.iso.date().safeParse(due).success) return fail(`${kind} needs an interval of 1 to 120 months and a due date`);
      plans.push({ kind, intervalMonths: interval.data, nextDueOn: due });
    }
    const key = fields.data.inventoryNo.toLowerCase();
    if (seen.has(key)) return fail(`Inventory number ${fields.data.inventoryNo} is already in use`);
    seen.add(key);
    return [{ fields: fields.data, location, plans }];
  });
  // All or nothing: a half-imported file would be hard to clean up.
  if (errors.length || !commit || !parsed.length) return { valid: parsed.length, errors: errors.slice(0, 100), imported: false };
  db.transaction(() => {
    const locations = new Map(db.all<{ id: number; name: string }>("SELECT id, name FROM locations").map((l) => [l.name.toLowerCase(), l.id]));
    for (const { fields, location, plans } of parsed) {
      let locationId = locations.get(location.toLowerCase());
      if (!locationId) locations.set(location.toLowerCase(), locationId = db.run("INSERT INTO locations (name) VALUES (?)", location).id);
      devices.insert({ ...fields, locationId }, plans, actor, "Imported the device from a file");
    }
  });
  return { valid: parsed.length, errors: [], imported: true };
}

export function exportDevices({ db }: Devices): string {
  const plans = Map.groupBy(db.all<{ id: number; kind: Kind; months: number; due: string }>("SELECT device_id AS id, kind, interval_months AS months, next_due_on AS due FROM plans"), (p) => p.id);
  const rows = db.all<Record<(typeof BASE)[number] | "status", string | null> & { id: number }>(
    `SELECT d.id, d.inventory_no, d.name, d.manufacturer, d.model, d.serial, l.name AS location, d.purchased_on, d.notes, d.status
     FROM devices d JOIN locations l ON l.id = d.location_id ORDER BY d.inventory_no`);
  return toCsv([[...COLUMNS, "status"], ...rows.map((r) => {
    const own = plans.get(r.id) ?? [];
    return [...BASE.map((c) => r[c]), ...KINDS.flatMap((k) => { const p = own.find((x) => x.kind === k); return [p?.months ?? null, p?.due ?? null]; }), r.status];
  })]);
}

export function exportInspections({ db }: Devices, from: string, to: string): string {
  const rows = db.all<Record<string, string>>(
    `SELECT i.performed_on, d.inventory_no, d.name, d.serial, i.kind, CASE i.passed WHEN 1 THEN 'passed' ELSE 'failed' END AS result, u.name AS inspector, i.note
     FROM inspections i JOIN devices d ON d.id = i.device_id JOIN users u ON u.id = i.user_id WHERE i.performed_on BETWEEN ? AND ? ORDER BY i.performed_on, i.id`, from, to);
  const columns = ["performed_on", "inventory_no", "name", "serial", "kind", "result", "inspector", "note"];
  return toCsv([columns, ...rows.map((r) => columns.map((c) => r[c]!))]);
}
