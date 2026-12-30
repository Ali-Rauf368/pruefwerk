import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Location, Role } from "../shared/types.ts";
import type { Actor, Devices } from "./devices.ts";
import { HttpError } from "./errors.ts";
import * as schema from "./schemas.ts";
import { exportDevices, exportInspections, importDevices } from "./transfer.ts";

interface Context { devices: Devices; clock: () => number; today: () => string; atLeast: (role: Role) => (request: FastifyRequest) => Promise<void> }

export function deviceRoutes({ devices, clock, today, atLeast }: Context) {
  const { db } = devices;
  const technician = { preHandler: atLeast("technician") };
  const actor = (request: FastifyRequest): Actor => ({ userId: request.user.id, now: clock(), today: today() });
  const idOf = (request: FastifyRequest) => schema.idParams.parse(request.params).id;
  const done = (reply: FastifyReply) => reply.code(204).send();
  const sendCsv = (reply: FastifyReply, name: string, csv: string) =>
    reply.header("content-disposition", `attachment; filename="${name}-${today()}.csv"`).type("text/csv; charset=utf-8").send(csv);

  return async function routes(app: FastifyInstance) {
    app.get("/api/dashboard", async () => devices.dashboard(today()));

    app.get("/api/devices", async (request) => devices.list(schema.deviceQuery.parse(request.query), today()));
    app.get("/api/devices/:id", async (request) => devices.get(idOf(request)));
    app.get("/api/labels/:code", async (request) => devices.idByCode((request.params as { code: string }).code));
    app.post("/api/devices", technician, async (request, reply) => {
      const { fields, plans } = schema.createDevice.parse(request.body);
      return reply.code(201).send({ id: devices.create(fields, plans, actor(request)) });
    });
    app.put("/api/devices/:id", technician, async (request, reply) => {
      const { version, fields, plans } = schema.updateDevice.parse(request.body);
      devices.update(idOf(request), version, fields, plans, actor(request));
      return done(reply);
    });
    app.post("/api/devices/:id/status", technician, async (request, reply) => {
      const { status, reason } = schema.statusChange.parse(request.body);
      devices.changeStatus(idOf(request), status, reason, actor(request));
      return done(reply);
    });
    app.post("/api/devices/:id/inspections", technician, async (request, reply) => {
      devices.recordInspection(idOf(request), schema.inspection.parse(request.body), actor(request));
      return done(reply);
    });
    // Everyone can report a fault: whoever notices it should not have to look for a technician.
    app.post("/api/devices/:id/faults", async (request, reply) =>
      reply.code(201).send({ id: devices.reportFault(idOf(request), schema.newFault.parse(request.body), actor(request)) }));

    app.get("/api/faults", async (request) => {
      const { status, mine, page } = schema.faultQuery.parse(request.query);
      return devices.faults({ status, page, ...(mine && { assignee: request.user.id }) });
    });
    app.patch("/api/faults/:id", technician, async (request, reply) => {
      devices.updateFault(idOf(request), schema.faultChange.parse(request.body), actor(request));
      return done(reply);
    });

    app.get("/api/locations", async () => db.all<Location>(
      "SELECT l.id, l.name, (SELECT COUNT(*) FROM devices d WHERE d.location_id = l.id) AS deviceCount FROM locations l ORDER BY l.name COLLATE NOCASE"));
    const requireFreeName = (name: string, exceptId = 0) => {
      if (db.get("SELECT 1 FROM locations WHERE name = ? AND id <> ?", name, exceptId)) throw new HttpError(409, "This location already exists");
    };
    app.post("/api/locations", technician, async (request, reply) => {
      const { name } = schema.locationBody.parse(request.body);
      requireFreeName(name);
      return reply.code(201).send({ id: db.run("INSERT INTO locations (name) VALUES (?)", name).id });
    });
    app.put("/api/locations/:id", technician, async (request, reply) => {
      const { name } = schema.locationBody.parse(request.body);
      requireFreeName(name, idOf(request));
      if (!db.run("UPDATE locations SET name = ? WHERE id = ?", name, idOf(request)).changes) throw new HttpError(404, "Location not found");
      return done(reply);
    });
    app.delete("/api/locations/:id", technician, async (request, reply) => {
      if (db.get("SELECT 1 FROM devices WHERE location_id = ?", idOf(request))) throw new HttpError(409, "Move the devices in this location first");
      if (!db.run("DELETE FROM locations WHERE id = ?", idOf(request)).changes) throw new HttpError(404, "Location not found");
      return done(reply);
    });

    app.get("/api/labels", technician, async (request) => devices.labels(schema.labelQuery.parse(request.query)));
    app.post("/api/import", { ...technician, bodyLimit: 4 * 1024 * 1024 }, async (request) => {
      const { csv, commit } = schema.importBody.parse(request.body);
      return importDevices(devices, csv, commit, actor(request));
    });
    app.get("/api/export/devices", technician, async (_request, reply) => sendCsv(reply, "devices", exportDevices(devices)));
    app.get("/api/export/inspections", technician, async (request, reply) => {
      const { from, to } = schema.dateRange.parse(request.query);
      return sendCsv(reply, "inspections", exportInspections(devices, from, to));
    });
  };
}
