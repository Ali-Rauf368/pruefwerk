import type { FastifyInstance } from "fastify";
import { buildApp } from "../server/app.ts";
import { Database } from "../server/db.ts";
import type { Device, Role } from "../shared/types.ts";

export const PASSWORD = "a long enough password";
export const START = Date.parse("2026-12-30T10:00:00+01:00");

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
export type Client = Awaited<ReturnType<typeof startApp>>["admin"];

export async function startApp() {
  const db = new Database(":memory:");
  const time = { now: START };
  const app: FastifyInstance = await buildApp({ db, timezone: "Europe/Berlin", cookieSecure: false, passwordCost: 2 ** 10, loginLimit: 1000, clock: () => time.now, webRoot: "/nonexistent" });
  const client = (cookie = "") => ({
    async send(method: Method, url: string, payload?: object) {
      const r = await app.inject({ method, url: `/api${url}`, headers: { cookie }, ...(payload && { payload }) });
      const set = r.cookies.find((c) => c.name === "session");
      if (set) cookie = `session=${set.value}`;
      return r;
    },
    async device(id: number) { return (await this.send("GET", `/devices/${id}`)).json<Device>(); },
  });
  const admin = client();
  await admin.send("POST", "/setup", { organisation: "Klinik Test", name: "Ada", email: "ada@example.com", password: PASSWORD });
  const addPerson = async (name: string, role: Role) => {
    const { path } = (await admin.send("POST", "/users", { name, email: `${name}@example.com`, role })).json<{ path: string }>();
    const person = client();
    await person.send("POST", "/welcome", { token: path.split("#")[1], password: PASSWORD });
    return person;
  };
  const { id: locationId } = (await admin.send("POST", "/locations", { name: "Station 3" })).json<{ id: number }>();
  const fields = (inventoryNo: string, more = {}) => ({ inventoryNo, name: "Infusion pump", manufacturer: "Acme", model: "P1", serial: "S-1", locationId, purchasedOn: null, notes: "", ...more });
  const addDevice = async (inventoryNo: string, plans: object[] = [], more = {}) => {
    const r = await admin.send("POST", "/devices", { fields: fields(inventoryNo, more), plans });
    if (r.statusCode !== 201) throw new Error(r.body);
    return r.json<{ id: number }>().id;
  };
  return { app, db, time, client, admin, addPerson, addDevice, fields, locationId, stop: async () => { await app.close(); db.close(); } };
}
