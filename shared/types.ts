export const ROLES = ["staff", "technician", "admin"] as const;
export type Role = (typeof ROLES)[number];
export const DEVICE_STATUSES = ["in_use", "out_of_service", "retired"] as const;
export type DeviceStatus = (typeof DEVICE_STATUSES)[number];
export const KINDS = ["STK", "MTK", "DGUV", "service"] as const;
export type Kind = (typeof KINDS)[number];
export const SEVERITIES = ["safety", "limited", "minor"] as const;
export type Severity = (typeof SEVERITIES)[number];
export const FAULT_STATUSES = ["open", "in_progress", "resolved"] as const;
export type FaultStatus = (typeof FAULT_STATUSES)[number];
export const PAGE_SIZE = 25;
/** Inspections due within this many days count as "due soon". */
export const SOON_DAYS = 30;

export interface User { id: number; name: string; email: string; role: Role }
export interface Session { setupNeeded: boolean; organisation: string | null; today: string; user: User | null }
export interface Person { id: number; name: string; role: Role; active: boolean }
export interface TeamMember extends Person { email: string; joined: boolean }
export interface Location { id: number; name: string; deviceCount: number }

export interface DeviceFields {
  inventoryNo: string; name: string; manufacturer: string; model: string; serial: string;
  locationId: number; purchasedOn: string | null; notes: string;
}
export interface DeviceRow {
  id: number; inventoryNo: string; name: string; manufacturer: string; model: string; location: string;
  status: DeviceStatus; nextDueOn: string | null; openFaults: number;
}
export interface Page<T> { items: T[]; total: number; page: number }
export interface Plan { kind: Kind; intervalMonths: number; nextDueOn: string }
export interface Inspection { id: number; kind: Kind; performedOn: string; passed: boolean; note: string; by: string }
export interface Fault {
  id: number; deviceId: number; deviceName: string; inventoryNo: string; location: string; title: string; description: string;
  severity: Severity; status: FaultStatus; reporter: string; assigneeId: number | null; assignee: string | null;
  createdAt: number; resolvedAt: number | null; resolution: string;
}
export interface HistoryEntry { id: number; at: number; by: string; text: string }
export interface Device extends DeviceFields {
  id: number; code: string; status: DeviceStatus; version: number; location: string;
  plans: Plan[]; inspections: Inspection[]; faults: Fault[]; history: HistoryEntry[];
  /** Why the device can't go back into use yet. */
  blockers: string[];
}
export interface Dashboard {
  devices: number; outOfService: number; openFaults: number; overdue: number; dueSoon: number;
  nextInspections: { deviceId: number; inventoryNo: string; name: string; location: string; kind: Kind; dueOn: string }[];
  urgentFaults: Fault[];
}
export interface ImportResult { valid: number; errors: { row: number; message: string }[]; imported: boolean }
export interface Label { id: number; inventoryNo: string; name: string; code: string }
