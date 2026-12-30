import { randomBytes } from "node:crypto";
import { addDays, addMonths } from "../shared/dates.ts";
import {
  PAGE_SIZE, SOON_DAYS, type Dashboard, type Device, type DeviceFields, type DeviceRow, type DeviceStatus, type Fault, type FaultStatus,
  type HistoryEntry, type Inspection, type Kind, type Label, type Page, type Plan, type Severity,
} from "../shared/types.ts";
import type { Database } from "./db.ts";
import { HttpError } from "./errors.ts";

export interface Actor { userId: number; now: number; today: string }
export interface DeviceFilter { q?: string; location?: number; status?: DeviceStatus; due?: "overdue" | "soon"; page: number }

const STATUS_TEXT: Record<DeviceStatus, string> = { in_use: "in use", out_of_service: "out of service", retired: "retired" };
const FIELD_TEXT = { inventoryNo: "inventory number", name: "name", manufacturer: "manufacturer", model: "model", serial: "serial number", purchasedOn: "purchase date", notes: "notes" };
const FAULTS = `SELECT f.id, f.device_id AS deviceId, d.name AS deviceName, d.inventory_no AS inventoryNo, l.name AS location, f.title, f.description, f.severity, f.status,
  r.name AS reporter, f.assignee_id AS assigneeId, a.name AS assignee, f.created_at AS createdAt, f.resolved_at AS resolvedAt, f.resolution
  FROM faults f JOIN devices d ON d.id = f.device_id JOIN locations l ON l.id = d.location_id JOIN users r ON r.id = f.reporter_id LEFT JOIN users a ON a.id = f.assignee_id`;
const URGENT_FIRST = "ORDER BY f.status = 'resolved', CASE f.severity WHEN 'safety' THEN 0 WHEN 'limited' THEN 1 ELSE 2 END, f.created_at DESC, f.id DESC";

/** Every rule about devices, inspections and faults lives here, so no route can get around one. */
export class Devices {
  readonly db: Database;
  constructor(db: Database) { this.db = db; }

  #log(deviceId: number, actor: Actor, text: string) {
    this.db.run("INSERT INTO history (device_id, user_id, at, text) VALUES (?, ?, ?, ?)", deviceId, actor.userId, actor.now, text);
  }
  #require(id: number) {
    const row = this.db.get<{ id: number; status: DeviceStatus; version: number }>("SELECT id, status, version FROM devices WHERE id = ?", id);
    if (!row) throw new HttpError(404, "Device not found");
    return row;
  }
  #requireActive(id: number) {
    const row = this.#require(id);
    if (row.status === "retired") throw new HttpError(409, "This device is retired");
    return row;
  }
  #locationName(id: number) {
    const row = this.db.get<{ name: string }>("SELECT name FROM locations WHERE id = ?", id);
    if (!row) throw new HttpError(400, "Unknown location");
    return row.name;
  }
  #requireFreeNumber(inventoryNo: string, exceptId = 0) {
    if (this.db.get("SELECT 1 FROM devices WHERE inventory_no = ? AND id <> ?", inventoryNo, exceptId)) {
      throw new HttpError(409, `Inventory number ${inventoryNo} is already in use`);
    }
  }

  list(filter: DeviceFilter, today: string): Page<DeviceRow> {
    const where: string[] = [], values: (string | number)[] = [];
    const add = (sql: string, ...v: (string | number)[]) => { where.push(sql); values.push(...v); };
    if (filter.status) add("d.status = ?", filter.status); else if (!filter.q) add("d.status <> 'retired'");
    if (filter.location) add("d.location_id = ?", filter.location);
    if (filter.due === "overdue") add("d.status <> 'retired' AND d.id IN (SELECT device_id FROM plans WHERE next_due_on < ?)", today);
    if (filter.due === "soon") add("d.status <> 'retired' AND d.id IN (SELECT device_id FROM plans WHERE next_due_on BETWEEN ? AND ?)", today, addDays(today, SOON_DAYS));
    for (const word of (filter.q ?? "").split(/\s+/).filter(Boolean).slice(0, 5)) {
      add("(d.inventory_no || ' ' || d.name || ' ' || d.manufacturer || ' ' || d.model || ' ' || d.serial) LIKE ? ESCAPE '\\'", `%${word.replace(/[\\%_]/g, "\\$&")}%`);
    }
    const condition = where.length ? `WHERE ${where.join(" AND ")}` : "";
    return {
      page: filter.page,
      total: this.db.count(`SELECT COUNT(*) AS n FROM devices d ${condition}`, ...values),
      // The page is chosen first, so due dates and faults are only looked up for the rows shown.
      items: this.db.all<DeviceRow>(
        `SELECT d.id, d.inventory_no AS inventoryNo, d.name, d.manufacturer, d.model, l.name AS location, d.status,
           (SELECT MIN(next_due_on) FROM plans p WHERE p.device_id = d.id) AS nextDueOn,
           (SELECT COUNT(*) FROM faults f WHERE f.device_id = d.id AND f.status <> 'resolved') AS openFaults
         FROM (SELECT * FROM devices d ${condition} ORDER BY d.inventory_no LIMIT ${PAGE_SIZE} OFFSET ?) d
         JOIN locations l ON l.id = d.location_id ORDER BY d.inventory_no`, ...values, (filter.page - 1) * PAGE_SIZE),
    };
  }

  get(id: number): Device {
    const device = this.db.get<Omit<Device, "plans" | "inspections" | "faults" | "history" | "blockers">>(
      `SELECT d.id, d.code, d.inventory_no AS inventoryNo, d.name, d.manufacturer, d.model, d.serial, d.location_id AS locationId, l.name AS location,
         d.purchased_on AS purchasedOn, d.notes, d.status, d.version FROM devices d JOIN locations l ON l.id = d.location_id WHERE d.id = ?`, id);
    if (!device) throw new HttpError(404, "Device not found");
    return {
      ...device,
      plans: this.plans(id),
      inspections: this.db.all<Omit<Inspection, "passed"> & { passed: number }>(
        `SELECT i.id, i.kind, i.performed_on AS performedOn, i.passed, i.note, u.name AS by FROM inspections i JOIN users u ON u.id = i.user_id
         WHERE i.device_id = ? ORDER BY i.performed_on DESC, i.id DESC`, id).map((i) => ({ ...i, passed: i.passed === 1 })),
      faults: this.db.all<Fault>(`${FAULTS} WHERE f.device_id = ? ${URGENT_FIRST}`, id),
      history: this.db.all<HistoryEntry>("SELECT h.id, h.at, u.name AS by, h.text FROM history h JOIN users u ON u.id = h.user_id WHERE h.device_id = ? ORDER BY h.id DESC LIMIT 200", id),
      blockers: this.blockers(id),
    };
  }
  plans(id: number) {
    return this.db.all<Plan>("SELECT kind, interval_months AS intervalMonths, next_due_on AS nextDueOn FROM plans WHERE device_id = ? ORDER BY next_due_on, kind", id);
  }
  idByCode(code: string) {
    const row = this.db.get<{ id: number }>("SELECT id FROM devices WHERE code = ?", code);
    if (!row) throw new HttpError(404, "No device has this label");
    return row;
  }
  labels(ids: { location?: number }): Label[] {
    return this.db.all<Label>(
      `SELECT id, inventory_no AS inventoryNo, name, code FROM devices WHERE status <> 'retired' ${ids.location ? "AND location_id = ?" : ""} ORDER BY inventory_no LIMIT 500`,
      ...(ids.location ? [ids.location] : []));
  }

  blockers(id: number): string[] {
    const faults = this.db.count("SELECT COUNT(*) AS n FROM faults WHERE device_id = ? AND severity = 'safety' AND status <> 'resolved'", id);
    const failed = this.db.all<{ kind: Kind }>(
      `SELECT kind FROM inspections i WHERE device_id = ?1 AND passed = 0 AND id =
         (SELECT id FROM inspections WHERE device_id = ?1 AND kind = i.kind ORDER BY performed_on DESC, id DESC LIMIT 1)`, id);
    return [
      ...(faults ? [faults === 1 ? "A safety fault is still open" : `${faults} safety faults are still open`] : []),
      ...failed.map((f) => `The last ${f.kind} inspection was failed`),
    ];
  }

  /** Must run inside a transaction. */
  insert(fields: DeviceFields, plans: Plan[], actor: Actor, how = "Added the device"): number {
    this.#locationName(fields.locationId);
    this.#requireFreeNumber(fields.inventoryNo);
    const { id } = this.db.run(
      `INSERT INTO devices (code, inventory_no, name, manufacturer, model, serial, location_id, purchased_on, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      randomBytes(9).toString("base64url"), fields.inventoryNo, fields.name, fields.manufacturer, fields.model, fields.serial, fields.locationId, fields.purchasedOn, fields.notes);
    for (const p of plans) this.db.run("INSERT INTO plans (device_id, kind, interval_months, next_due_on) VALUES (?, ?, ?, ?)", id, p.kind, p.intervalMonths, p.nextDueOn);
    this.#log(id, actor, how);
    return id;
  }
  create(fields: DeviceFields, plans: Plan[], actor: Actor) { return this.db.transaction(() => this.insert(fields, plans, actor)); }

  update(id: number, version: number, fields: DeviceFields, plans: Plan[], actor: Actor) {
    this.db.transaction(() => {
      this.#requireActive(id);
      const old = this.get(id);
      if (old.version !== version) throw new HttpError(409, "Someone else changed this device in the meantime. Reload the page and try again.");
      this.#requireFreeNumber(fields.inventoryNo, id);
      const location = this.#locationName(fields.locationId);
      const changes = (Object.keys(FIELD_TEXT) as (keyof typeof FIELD_TEXT)[]).filter((k) => old[k] !== fields[k])
        .map((k) => (k === "notes" ? "notes" : `${FIELD_TEXT[k]} from "${old[k] ?? ""}" to "${fields[k] ?? ""}"`));
      if (old.locationId !== fields.locationId) changes.push(`location from "${old.location}" to "${location}"`);
      const describe = (list: Plan[]) => [...list].sort((a, b) => a.kind.localeCompare(b.kind)).map((p) => `${p.kind} every ${p.intervalMonths} months, next ${p.nextDueOn}`).join("; ") || "none";
      if (describe(old.plans) !== describe(plans)) changes.push(`inspection plan from "${describe(old.plans)}" to "${describe(plans)}"`);
      if (!changes.length) return;
      this.db.run(
        `UPDATE devices SET inventory_no = ?, name = ?, manufacturer = ?, model = ?, serial = ?, location_id = ?, purchased_on = ?, notes = ?, version = version + 1 WHERE id = ?`,
        fields.inventoryNo, fields.name, fields.manufacturer, fields.model, fields.serial, fields.locationId, fields.purchasedOn, fields.notes, id);
      this.db.run("DELETE FROM plans WHERE device_id = ?", id);
      for (const p of plans) this.db.run("INSERT INTO plans (device_id, kind, interval_months, next_due_on) VALUES (?, ?, ?, ?)", id, p.kind, p.intervalMonths, p.nextDueOn);
      this.#log(id, actor, `Changed ${changes.join(", ")}`);
    });
  }

  #setStatus(id: number, from: DeviceStatus, to: DeviceStatus, reason: string, actor: Actor) {
    if (from === to) return;
    this.db.run("UPDATE devices SET status = ?, version = version + 1 WHERE id = ?", to, id);
    this.#log(id, actor, `Marked as ${STATUS_TEXT[to]}: ${reason}`);
  }
  changeStatus(id: number, status: DeviceStatus, reason: string, actor: Actor) {
    this.db.transaction(() => {
      const device = this.#requireActive(id);
      if (status === "in_use") {
        const blockers = this.blockers(id);
        if (blockers.length) throw new HttpError(409, `This device can't go back into use. ${blockers.join(". ")}.`);
      }
      this.#setStatus(id, device.status, status, reason, actor);
    });
  }

  recordInspection(id: number, input: { kind: Kind; performedOn: string; passed: boolean; note: string }, actor: Actor) {
    this.db.transaction(() => {
      const device = this.#requireActive(id);
      if (input.performedOn > actor.today) throw new HttpError(400, "The inspection date can't be in the future");
      const isLatest = !this.db.get("SELECT 1 FROM inspections WHERE device_id = ? AND kind = ? AND performed_on > ?", id, input.kind, input.performedOn);
      this.db.run("INSERT INTO inspections (device_id, kind, performed_on, passed, note, user_id) VALUES (?, ?, ?, ?, ?, ?)",
        id, input.kind, input.performedOn, input.passed ? 1 : 0, input.note, actor.userId);
      this.#log(id, actor, `Recorded ${input.kind} inspection of ${input.performedOn}: ${input.passed ? "passed" : "failed"}`);
      // An older inspection entered later is kept on record but changes nothing today.
      if (!isLatest) return;
      if (input.passed) {
        const plan = this.plans(id).find((p) => p.kind === input.kind);
        if (plan) this.db.run("UPDATE plans SET next_due_on = ? WHERE device_id = ? AND kind = ?", addMonths(input.performedOn, plan.intervalMonths), id, input.kind);
        this.db.run("UPDATE devices SET version = version + 1 WHERE id = ?", id);
      } else {
        this.#addFault(id, { title: `${input.kind} inspection failed`, description: input.note, severity: "safety" }, actor);
        this.#setStatus(id, device.status, "out_of_service", `${input.kind} inspection failed`, actor);
      }
    });
  }

  #addFault(id: number, input: { title: string; description: string; severity: Severity }, actor: Actor) {
    this.#log(id, actor, `Reported a fault: ${input.title}`);
    return this.db.run("INSERT INTO faults (device_id, title, description, severity, reporter_id, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      id, input.title, input.description, input.severity, actor.userId, actor.now).id;
  }
  reportFault(id: number, input: { title: string; description: string; severity: Severity }, actor: Actor) {
    return this.db.transaction(() => {
      const device = this.#requireActive(id);
      const faultId = this.#addFault(id, input, actor);
      if (input.severity === "safety") this.#setStatus(id, device.status, "out_of_service", "safety fault reported", actor);
      return faultId;
    });
  }
  faults(filter: { status: "active" | "resolved"; assignee?: number; page: number }): Page<Fault> {
    const where = `WHERE f.status ${filter.status === "active" ? "<>" : "="} 'resolved'${filter.assignee ? " AND f.assignee_id = ?" : ""}`;
    const values = filter.assignee ? [filter.assignee] : [];
    return {
      page: filter.page,
      total: this.db.count(`SELECT COUNT(*) AS n FROM faults f ${where}`, ...values),
      items: this.db.all<Fault>(`${FAULTS} ${where} ${URGENT_FIRST} LIMIT ${PAGE_SIZE} OFFSET ?`, ...values, (filter.page - 1) * PAGE_SIZE),
    };
  }
  updateFault(faultId: number, change: { status?: FaultStatus; assigneeId?: number | null; resolution?: string }, actor: Actor) {
    this.db.transaction(() => {
      const fault = this.db.get<{ deviceId: number; title: string; status: FaultStatus; assigneeId: number | null; severity: Severity }>(
        "SELECT device_id AS deviceId, title, status, assignee_id AS assigneeId, severity FROM faults WHERE id = ?", faultId);
      if (!fault) throw new HttpError(404, "Fault not found");
      const device = this.#require(fault.deviceId);
      if (change.assigneeId !== undefined && change.assigneeId !== fault.assigneeId) {
        const person = change.assigneeId === null ? null
          : this.db.get<{ name: string }>("SELECT name FROM users WHERE id = ? AND active = 1 AND role <> 'staff'", change.assigneeId);
        if (person === undefined) throw new HttpError(400, "Faults can only be assigned to technicians");
        this.db.run("UPDATE faults SET assignee_id = ? WHERE id = ?", change.assigneeId, faultId);
        this.#log(fault.deviceId, actor, person ? `Assigned "${fault.title}" to ${person.name}` : `Unassigned "${fault.title}"`);
      }
      if (!change.status || change.status === fault.status) return;
      if (change.status === "resolved") {
        if (!change.resolution) throw new HttpError(400, "Describe what was done");
        this.db.run("UPDATE faults SET status = 'resolved', resolved_at = ?, resolution = ? WHERE id = ?", actor.now, change.resolution, faultId);
        this.#log(fault.deviceId, actor, `Resolved "${fault.title}": ${change.resolution}`);
        return;
      }
      if (fault.status === "resolved" && device.status === "retired") throw new HttpError(409, "This device is retired");
      this.db.run("UPDATE faults SET status = ?, resolved_at = NULL WHERE id = ?", change.status, faultId);
      this.#log(fault.deviceId, actor, fault.status === "resolved" ? `Reopened "${fault.title}"` : `"${fault.title}" is now ${change.status === "open" ? "open" : "in progress"}`);
      if (fault.status === "resolved" && fault.severity === "safety") this.#setStatus(fault.deviceId, device.status, "out_of_service", "safety fault reopened", actor);
    });
  }

  dashboard(today: string): Dashboard {
    const active = "device_id IN (SELECT id FROM devices WHERE status <> 'retired')";
    return {
      devices: this.db.count("SELECT COUNT(*) AS n FROM devices WHERE status <> 'retired'"),
      outOfService: this.db.count("SELECT COUNT(*) AS n FROM devices WHERE status = 'out_of_service'"),
      openFaults: this.db.count("SELECT COUNT(*) AS n FROM faults WHERE status <> 'resolved'"),
      overdue: this.db.count(`SELECT COUNT(DISTINCT device_id) AS n FROM plans WHERE next_due_on < ? AND ${active}`, today),
      dueSoon: this.db.count(`SELECT COUNT(DISTINCT device_id) AS n FROM plans WHERE next_due_on BETWEEN ? AND ? AND ${active}`, today, addDays(today, SOON_DAYS)),
      nextInspections: this.db.all(
        `SELECT p.device_id AS deviceId, d.inventory_no AS inventoryNo, d.name, l.name AS location, p.kind, p.next_due_on AS dueOn
         FROM plans p JOIN devices d ON d.id = p.device_id JOIN locations l ON l.id = d.location_id WHERE d.status <> 'retired' ORDER BY p.next_due_on, d.inventory_no LIMIT 8`),
      urgentFaults: this.db.all<Fault>(`${FAULTS} WHERE f.status <> 'resolved' ${URGENT_FIRST} LIMIT 6`),
    };
  }
}
