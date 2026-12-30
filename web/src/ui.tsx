import { Component, createContext, use, useEffect, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { dueState } from "../../shared/dates.ts";
import { PAGE_SIZE, type DeviceStatus, type FaultStatus, type Kind, type Severity, type User } from "../../shared/types.ts";

export const KIND_LABEL: Record<Kind, string> = { STK: "STK, safety check", MTK: "MTK, measurement check", DGUV: "DGUV V3, electrical check", service: "Service" };
export const STATUS_LABEL: Record<DeviceStatus, string> = { in_use: "In use", out_of_service: "Out of service", retired: "Retired" };
export const SEVERITY_LABEL: Record<Severity, string> = { safety: "Unsafe", limited: "Works partly", minor: "Minor" };
export const FAULT_LABEL: Record<FaultStatus, string> = { open: "Open", in_progress: "In progress", resolved: "Resolved" };

/** Who is signed in, and today's date at the clinic. */
export const Current = createContext<{ user: User; today: string; organisation: string }>(null!);
export const useCurrent = () => use(Current);
export const useCanManage = () => useCurrent().user.role !== "staff";

export const formatDate = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
export const formatTime = (at: number) => new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;
export function readForm(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  return Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
}
export function useTitle(title: string) { useEffect(() => { document.title = `${title} · Prüfwerk`; }, [title]); }

export const ErrorText = ({ error }: { error: Error | null }) => error && <p className="error" role="alert">{error.message}</p>;
export function Await<T>({ query, children }: { query: { data: T | undefined; error: Error | null; refetch: () => unknown }; children: (data: NonNullable<T>) => ReactNode }) {
  if (query.data) return children(query.data);
  if (!query.error) return <p className="muted" role="status">Loading…</p>;
  return <div className="notice bad" role="alert"><p>{query.error.message}</p><button className="button" onClick={() => void query.refetch()}>Try again</button></div>;
}
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override render() {
    return this.state.failed
      ? <div className="notice bad" role="alert"><p>This page stopped working. Saved data is safe.</p><button className="button" onClick={() => location.reload()}>Reload</button></div>
      : this.props.children;
  }
}
export const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => (
  <label className="field"><span>{label}{hint && <small> {hint}</small>}</span>{children}</label>
);

const DUE_TEXT = { ok: "due", soon: "due soon", overdue: "overdue since" };
/** The round inspection sticker found on German devices: month above year, coloured by urgency. */
export function Sticker({ dueOn, large }: { dueOn: string; large?: boolean }) {
  const state = dueState(dueOn, useCurrent().today);
  const [year, month] = dueOn.split("-") as [string, string];
  return (
    <span className={`sticker ${state}${large ? " large" : ""}`} title={`${DUE_TEXT[state]} ${formatDate(dueOn)}`}>
      <span aria-hidden><b>{month}</b><i>{year.slice(2)}</i></span><span className="sr-only">{DUE_TEXT[state]} {formatDate(dueOn)}</span>
    </span>
  );
}
export const StatusTag = ({ status }: { status: DeviceStatus }) => <span className={`tag ${status}`}>{STATUS_LABEL[status]}</span>;
export const SeverityTag = ({ severity }: { severity: Severity }) => <span className={`tag ${severity}`}>{SEVERITY_LABEL[severity]}</span>;

export function Pager({ page, total, onPage }: { page: number; total: number; onPage: (page: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (pages === 1) return null;
  return (
    <nav className="pager" aria-label="Pages">
      <button className="button" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
      <span>Page {page} of {pages}</span>
      <button className="button" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</button>
    </nav>
  );
}
export const DeviceLink = ({ id, name, inventoryNo, sub }: { id: number; name: string; inventoryNo: string; sub: string }) => (
  <Link className="device-link" to={`/devices/${id}`}><strong>{name}</strong><small>{inventoryNo}, {sub}</small></Link>
);
