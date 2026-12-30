import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../server/config.ts";
import { hashPassword, verifyPassword } from "../server/passwords.ts";
import type { Session, TeamMember } from "../shared/types.ts";
import { PASSWORD, startApp } from "./helpers.ts";

let t: Awaited<ReturnType<typeof startApp>>;
beforeEach(async () => { t = await startApp(); });
afterEach(() => t.stop());
const login = (email: string, password = PASSWORD) => t.client().send("POST", "/login", { email, password });
const team = async () => (await t.admin.send("GET", "/users")).json<TeamMember[]>();

describe("roles", () => {
  it("let staff look and report, nothing more", async () => {
    const staff = await t.addPerson("Sue", "staff");
    const id = await t.addDevice("A-1");
    expect((await staff.send("GET", `/devices/${id}`)).statusCode).toBe(200);
    expect((await staff.send("POST", `/devices/${id}/faults`, { title: "Broken", description: "", severity: "minor" })).statusCode).toBe(201);
    const denied = [
      await staff.send("POST", "/devices", {}), await staff.send("PUT", `/devices/${id}`, {}), await staff.send("POST", `/devices/${id}/status`, {}),
      await staff.send("POST", `/devices/${id}/inspections`, {}), await staff.send("PATCH", "/faults/1", {}), await staff.send("POST", "/locations", {}),
      await staff.send("PUT", "/locations/1", {}), await staff.send("DELETE", "/locations/1"), await staff.send("GET", "/labels"), await staff.send("POST", "/import", {}),
      await staff.send("GET", "/export/devices"), await staff.send("GET", "/export/inspections"),
    ];
    expect(new Set(denied.map((r) => r.statusCode))).toEqual(new Set([403]));
  });
  it("keep the team page for admins", async () => {
    const tech = await t.addPerson("Tom", "technician");
    for (const r of [await tech.send("GET", "/users"), await tech.send("POST", "/users", {}), await tech.send("PATCH", "/users/1", {}), await tech.send("POST", "/users/1/link")]) expect(r.statusCode).toBe(403);
  });
  it("require a sign-in everywhere", async () => {
    for (const url of ["/dashboard", "/devices", "/devices/1", "/faults", "/people", "/users", "/locations", "/labels", "/labels/x", "/export/devices"]) {
      expect((await t.client().send("GET", url)).statusCode, url).toBe(401);
    }
  });
});

describe("accounts", () => {
  it("can be set up only once", async () => {
    expect((await t.client().send("GET", "/session")).json<Session>()).toMatchObject({ setupNeeded: false, user: null, today: "2026-12-30" });
    expect((await t.client().send("POST", "/setup", { organisation: "X", name: "Eve", email: "eve@example.com", password: PASSWORD })).statusCode).toBe(409);
  });
  it("open with a link that works once and expires", async () => {
    const invite = async (email: string) => (await t.admin.send("POST", "/users", { name: "N", email, role: "staff" })).json<{ path: string }>().path.split("#")[1];
    const accept = (token: string | undefined) => t.client().send("POST", "/welcome", { token, password: PASSWORD });
    const token = await invite("one@example.com");
    expect((await login("one@example.com")).statusCode).toBe(401);
    expect([(await accept(token)).statusCode, (await accept(token)).statusCode]).toEqual([204, 400]);
    const late = await invite("two@example.com");
    t.time.now += 8 * 86_400_000;
    expect((await accept(late)).statusCode).toBe(400);
  });
  it("lose access at once when deactivated", async () => {
    const sue = await t.addPerson("Sue", "staff");
    const { id } = (await team()).find((u) => u.name === "Sue")!;
    await t.admin.send("PATCH", `/users/${id}`, { active: false });
    expect((await sue.send("GET", "/devices")).statusCode).toBe(401);
    expect((await login("sue@example.com")).statusCode).toBe(401);
  });
  it("always leave one working admin", async () => {
    const { id } = (await team())[0]!;
    await t.admin.send("POST", "/users", { name: "Pending", email: "p@example.com", role: "admin" });
    expect((await t.admin.send("PATCH", `/users/${id}`, { role: "staff" })).statusCode).toBe(409);
    expect((await t.admin.send("PATCH", `/users/${id}`, { active: false })).statusCode).toBe(409);
    await t.addPerson("Bea", "admin");
    expect((await t.admin.send("PATCH", `/users/${id}`, { role: "staff" })).statusCode).toBe(204);
  });
  it("sign out other devices when the password changes", async () => {
    const other = t.client();
    await other.send("POST", "/login", { email: "ada@example.com", password: PASSWORD });
    expect((await t.admin.send("POST", "/password", { currentPassword: "wrong", newPassword: "another long one" })).statusCode).toBe(400);
    expect((await t.admin.send("POST", "/password", { currentPassword: PASSWORD, newPassword: "another long one" })).statusCode).toBe(204);
    expect([(await other.send("GET", "/devices")).statusCode, (await t.admin.send("GET", "/devices")).statusCode]).toEqual([401, 200]);
  });
});

it("blocks cross-site writes", async () => {
  const r = await t.app.inject({ method: "POST", url: "/api/logout", headers: { "sec-fetch-site": "cross-site" } });
  expect(r.statusCode).toBe(403);
});
it("hashes passwords at full strength by default", async () => {
  const hash = await hashPassword(PASSWORD);
  expect(hash).toMatch(/^scrypt\$32768\$8\$3\$/);
  expect([await verifyPassword(PASSWORD, hash), await verifyPassword("wrong", hash)]).toEqual([true, false]);
});
it("explains invalid configuration", () => {
  expect(() => loadConfig({ PORT: "abc", TIMEZONE: "Mars" })).toThrow(/PORT[\s\S]*TIMEZONE|time zone/);
  expect(loadConfig({ NODE_ENV: "production" }).cookieSecure).toBe(true);
});
