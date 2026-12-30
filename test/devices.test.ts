import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Dashboard, DeviceRow, Fault, ImportResult, Page } from "../shared/types.ts";
import { startApp } from "./helpers.ts";

let t: Awaited<ReturnType<typeof startApp>>;
beforeEach(async () => { t = await startApp(); });
afterEach(() => t.stop());

const STK = { kind: "STK", intervalMonths: 24, nextDueOn: "2026-12-01" };
const inspect = (id: number, more = {}) => t.admin.send("POST", `/devices/${id}/inspections`, { kind: "STK", performedOn: "2026-12-30", passed: true, note: "", ...more });
const setStatus = (id: number, status: string) => t.admin.send("POST", `/devices/${id}/status`, { status, reason: "test" });
const report = (id: number, severity: string) => t.admin.send("POST", `/devices/${id}/faults`, { title: "Alarm silent", description: "", severity });

describe("inspections", () => {
  it("move the due date on when passed", async () => {
    const id = await t.addDevice("A-1", [STK]);
    expect((await inspect(id)).statusCode).toBe(204);
    expect((await t.admin.device(id)).plans).toEqual([{ ...STK, nextDueOn: "2028-12-30" }]);
  });
  it("take a device out of use when failed, until it passes again and the fault is fixed", async () => {
    const id = await t.addDevice("A-1", [STK]);
    await inspect(id, { passed: false, note: "Leakage current too high" });
    let d = await t.admin.device(id);
    expect(d).toMatchObject({ status: "out_of_service", plans: [STK], faults: [{ title: "STK inspection failed", severity: "safety" }] });
    expect(d.blockers).toHaveLength(2);
    expect((await setStatus(id, "in_use")).statusCode).toBe(409);
    await t.admin.send("PATCH", `/faults/${d.faults[0]!.id}`, { status: "resolved", resolution: "New cable" });
    expect((await setStatus(id, "in_use")).statusCode).toBe(409);
    await inspect(id);
    expect((await setStatus(id, "in_use")).statusCode).toBe(204);
    d = await t.admin.device(id);
    expect(d).toMatchObject({ status: "in_use", blockers: [] });
  });
  it("change nothing today when an older one is entered late", async () => {
    const id = await t.addDevice("A-1", [STK]);
    await inspect(id);
    await inspect(id, { performedOn: "2024-12-01", passed: false, note: "old" });
    expect(await t.admin.device(id)).toMatchObject({ status: "in_use", faults: [], blockers: [], plans: [{ nextDueOn: "2028-12-30" }] });
  });
  it("reject future dates and failures without a reason", async () => {
    const id = await t.addDevice("A-1");
    expect((await inspect(id, { performedOn: "2026-12-31" })).statusCode).toBe(400);
    expect((await inspect(id, { passed: false })).statusCode).toBe(400);
  });
});

describe("faults", () => {
  it("only stop a device when safety is at risk", async () => {
    const id = await t.addDevice("A-1");
    await report(id, "minor");
    expect((await t.admin.device(id)).status).toBe("in_use");
    await report(id, "safety");
    expect(await t.admin.device(id)).toMatchObject({ status: "out_of_service", blockers: ["A safety fault is still open"] });
  });
  it("stop the device again when a safety fault is reopened", async () => {
    const id = await t.addDevice("A-1");
    const { id: fault } = (await report(id, "safety")).json();
    expect((await t.admin.send("PATCH", `/faults/${fault}`, { status: "resolved" })).statusCode).toBe(400);
    await t.admin.send("PATCH", `/faults/${fault}`, { status: "resolved", resolution: "Fixed" });
    await setStatus(id, "in_use");
    await t.admin.send("PATCH", `/faults/${fault}`, { status: "open" });
    expect((await t.admin.device(id)).status).toBe("out_of_service");
  });
  it("can be assigned to technicians only and show up as theirs", async () => {
    const tech = await t.addPerson("Tom", "technician");
    await t.addPerson("Sue", "staff");
    const people = (await tech.send("GET", "/people")).json<{ id: number; name: string }[]>();
    const who = (name: string) => people.find((p) => p.name === name)!.id;
    const { id: fault } = (await report(await t.addDevice("A-1"), "limited")).json();
    expect((await tech.send("PATCH", `/faults/${fault}`, { assigneeId: who("Sue") })).statusCode).toBe(400);
    expect((await tech.send("PATCH", `/faults/${fault}`, { assigneeId: who("Tom"), status: "in_progress" })).statusCode).toBe(204);
    expect((await tech.send("GET", "/faults?mine=true")).json<Page<Fault>>().items).toMatchObject([{ assignee: "Tom", status: "in_progress" }]);
    expect((await t.admin.send("GET", "/faults?mine=true")).json<Page<Fault>>().total).toBe(0);
  });
});

describe("devices", () => {
  it("don't let two people overwrite each other", async () => {
    const id = await t.addDevice("A-1");
    const body = { version: 1, plans: [], fields: t.fields("A-1", { name: "Pump B" }) };
    expect((await t.admin.send("PUT", `/devices/${id}`, body)).statusCode).toBe(204);
    expect((await t.admin.send("PUT", `/devices/${id}`, { ...body, fields: t.fields("A-1", { name: "Pump C" }) })).statusCode).toBe(409);
    const d = await t.admin.device(id);
    expect(d.name).toBe("Pump B");
    expect(d.history[0]!.text).toBe('Changed name from "Infusion pump" to "Pump B"');
  });
  it("have unique inventory numbers, whatever the case", async () => {
    await t.addDevice("a-1");
    expect((await t.admin.send("POST", "/devices", { fields: t.fields("A-1"), plans: [] })).statusCode).toBe(409);
  });
  it("are final once retired, and leave the due lists", async () => {
    const id = await t.addDevice("A-1", [STK]);
    expect((await t.admin.send("GET", "/dashboard")).json<Dashboard>()).toMatchObject({ devices: 1, overdue: 1 });
    await setStatus(id, "retired");
    expect((await t.admin.send("GET", "/dashboard")).json<Dashboard>()).toMatchObject({ devices: 0, overdue: 0, nextInspections: [] });
    for (const r of [await setStatus(id, "in_use"), await inspect(id), await report(id, "minor")]) expect(r.statusCode).toBe(409);
  });
  it("can be found by any words, filters and label", async () => {
    await t.addDevice("A-1", [STK]);
    const second = await t.addDevice("B-100%", [{ ...STK, nextDueOn: "2027-01-10" }], { name: "Ventilator" });
    const find = async (query: string) => (await t.admin.send("GET", `/devices?${query}`)).json<Page<DeviceRow>>().items.map((d) => d.inventoryNo);
    expect(await find("q=acme%20vent")).toEqual(["B-100%"]);
    expect(await find("q=%25")).toEqual(["B-100%"]);
    expect(await find("due=overdue")).toEqual(["A-1"]);
    expect(await find("due=soon")).toEqual(["B-100%"]);
    const { code } = await t.admin.device(second);
    expect((await t.admin.send("GET", `/labels/${code}`)).json()).toEqual({ id: second });
    expect((await t.admin.send("GET", "/labels/nope")).statusCode).toBe(404);
  });
  it("keep a history that can't be changed, even directly in the database", async () => {
    const id = await t.addDevice("A-1");
    await inspect(id);
    for (const sql of ["UPDATE history SET text = 'x'", "DELETE FROM history", "UPDATE inspections SET passed = 0", "DELETE FROM inspections", "DELETE FROM devices"]) {
      expect(() => t.db.raw.exec(sql)).toThrow(/permanent|retired/);
    }
  });
  it("keep a location while devices are in it", async () => {
    await t.addDevice("A-1");
    expect((await t.admin.send("DELETE", `/locations/${t.locationId}`)).statusCode).toBe(409);
  });
});

describe("import and export", () => {
  const HEAD = "inventory_no;name;location;purchased_on;stk_months;stk_due";
  const load = async (csv: string, commit: boolean) => (await t.admin.send("POST", "/import", { csv, commit })).json<ImportResult>();
  it("checks first, then imports everything", async () => {
    const csv = `${HEAD}\nX-1;Monitor;Labor;01.02.2025;24;2027-03-01\nX-2;Bed;station 3;;;\n`;
    expect(await load(csv, false)).toEqual({ valid: 2, errors: [], imported: false });
    expect(await load(csv, true)).toMatchObject({ imported: true });
    const rows = (await t.admin.send("GET", "/devices")).json<Page<DeviceRow>>().items;
    expect(rows).toMatchObject([{ inventoryNo: "X-1", location: "Labor", nextDueOn: "2027-03-01" }, { inventoryNo: "X-2", location: "Station 3" }]);
  });
  it("imports nothing when any row is wrong", async () => {
    const r = await load(`${HEAD}\nX-1;Monitor;Labor;;;\nX-1;Again;Labor;;;\nX-3;;Labor;;;\nX-4;Pump;Labor;31.02.2025;;\nX-5;Pump;Labor;;24;\n`, true);
    expect(r.errors.map((e) => e.row)).toEqual([3, 4, 5, 6]);
    expect((await t.admin.send("GET", "/devices")).json<Page<DeviceRow>>().total).toBe(0);
  });
  it("can read its own export", async () => {
    await t.addDevice("A-1", [STK], { notes: 'Says "beep"; loud' });
    const csv = (await t.admin.send("GET", "/export/devices")).body;
    expect((await load(csv.replace("A-1", "A-2"), true)).imported).toBe(true);
    const id = (await t.admin.send("GET", "/devices?q=A-2")).json<Page<DeviceRow>>().items[0]!.id;
    expect(await t.admin.device(id)).toMatchObject({ notes: 'Says "beep"; loud', plans: [STK] });
  });
  it("exports inspections of a period", async () => {
    await inspect(await t.addDevice("A-1"));
    expect((await t.admin.send("GET", "/export/inspections?from=2026-12-01&to=2026-12-31")).body).toContain("2026-12-30;A-1;Infusion pump;S-1;STK;passed;Ada;");
    expect((await t.admin.send("GET", "/export/inspections?from=2027-01-01&to=2027-01-31")).body).not.toContain("A-1");
  });
});
