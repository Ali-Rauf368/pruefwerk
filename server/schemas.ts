import { z } from "zod";
import { DEVICE_STATUSES, FAULT_STATUSES, KINDS, ROLES, SEVERITIES } from "../shared/types.ts";

const text = (label: string, max: number) => z.string().trim().max(max, `${label} can have up to ${max} characters`);
const required = (label: string, max: number) => text(label, max).min(1, `${label} is missing`);
const date = (label: string) => z.iso.date(`${label} is not a valid date`);
const page = z.coerce.number().int().min(1).max(100_000).default(1);
export const id = z.coerce.number().int().positive();
export const idParams = z.object({ id });

export const deviceFields = z.object({
  inventoryNo: required("Inventory number", 40), name: required("Name", 120), manufacturer: text("Manufacturer", 120), model: text("Model", 120),
  serial: text("Serial number", 80), locationId: id, purchasedOn: date("Purchase date").nullable(), notes: text("Notes", 2000),
});
const plans = z.array(z.object({
  kind: z.enum(KINDS), intervalMonths: z.number().int().min(1, "An interval needs at least 1 month").max(120, "An interval can have up to 120 months"), nextDueOn: date("Due date"),
})).max(KINDS.length).refine((list) => new Set(list.map((p) => p.kind)).size === list.length, "Each inspection type can only be planned once");
export const createDevice = z.object({ fields: deviceFields, plans });
export const updateDevice = createDevice.extend({ version: z.number().int() });
export const deviceQuery = z.object({
  q: z.string().trim().max(100).optional(), location: id.optional(), status: z.enum(DEVICE_STATUSES).optional(), due: z.enum(["overdue", "soon"]).optional(), page,
});
export const statusChange = z.object({ status: z.enum(DEVICE_STATUSES), reason: required("Reason", 300) });
export const inspection = z.object({ kind: z.enum(KINDS), performedOn: date("Inspection date"), passed: z.boolean(), note: text("Note", 2000) })
  .refine((i) => i.passed || i.note, "Describe why the inspection was failed");
export const newFault = z.object({ title: required("Title", 120), description: text("Description", 2000), severity: z.enum(SEVERITIES) });
export const faultQuery = z.object({ status: z.enum(["active", "resolved"]).default("active"), mine: z.enum(["true"]).optional(), page });
export const faultChange = z.object({ status: z.enum(FAULT_STATUSES), assigneeId: id.nullable(), resolution: text("Resolution", 2000) }).partial();
export const locationBody = z.object({ name: required("Location", 80) });
export const labelQuery = z.object({ location: id.optional() });
export const importBody = z.object({ csv: z.string().min(1, "The file is empty"), commit: z.boolean() });
export const dateRange = z.object({ from: date("Start date"), to: date("End date") });

const email = z.email("Enter a valid email address").max(254).toLowerCase();
const password = z.string().min(10, "Use at least 10 characters").max(200);
export const setup = z.object({ organisation: required("Organisation", 120), name: required("Name", 80), email, password });
export const login = z.object({ email: z.string().trim().toLowerCase().max(254), password: z.string().max(200) });
export const acceptLink = z.object({ token: z.string().max(100), password });
export const passwordChange = z.object({ currentPassword: z.string().max(200), newPassword: password });
export const newUser = z.object({ name: required("Name", 80), email, role: z.enum(ROLES) });
export const userChange = z.object({ role: z.enum(ROLES), active: z.boolean() }).partial();
