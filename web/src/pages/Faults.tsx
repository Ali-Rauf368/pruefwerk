import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import type { Fault, Page } from "../../../shared/types.ts";
import { api, useAction, usePaged, usePeople } from "../api.ts";
import { Await, count, ErrorText, FAULT_LABEL, Field, formatTime, Pager, readForm, SeverityTag, useCanManage, useTitle } from "../ui.tsx";

const TABS = [["", "Open"], ["mine", "Mine"], ["resolved", "Resolved"]] as const;

export function FaultsPage() {
  useTitle("Faults");
  const manages = useCanManage();
  const [params, setParams] = useSearchParams();
  const tab = params.get("show") ?? "", page = Number(params.get("page")) || 1;
  const faults = usePaged<Page<Fault>>(`/faults?page=${page}${tab === "resolved" ? "&status=resolved" : ""}${tab === "mine" ? "&mine=true" : ""}`);
  return (
    <div className="stack">
      <h1>Faults</h1>
      <div className="tabs" role="group" aria-label="Show">{TABS.filter(([id]) => manages || id !== "mine").map(([id, label]) => (
        <button key={id} className="button" aria-pressed={tab === id} onClick={() => setParams(id ? { show: id } : {})}>{label}</button>
      ))}</div>
      <Await query={faults}>{(d) => (
        <>
          <p className="muted" role="status">{count(d.total, "fault")}</p>
          <ul className={`stack${faults.isPlaceholderData ? " stale" : ""}`}>{d.items.map((f) => <FaultCard key={f.id} fault={f} />)}</ul>
          <Pager page={d.page} total={d.total} onPage={(p) => setParams({ ...(tab && { show: tab }), page: String(p) })} />
        </>
      )}</Await>
    </div>
  );
}

export function FaultCard({ fault: f, onDevicePage }: { fault: Fault; onDevicePage?: boolean }) {
  const manages = useCanManage();
  const people = usePeople(manages);
  const [resolving, setResolving] = useState(false);
  const change = useAction((c: { status?: string; assigneeId?: number | null; resolution?: string }) => api(`/faults/${f.id}`, "PATCH", c), () => setResolving(false));
  const open = f.status !== "resolved";
  return (
    <li className="panel fault">
      <div className="row top">
        <div><h3>{f.title}</h3>{!onDevicePage && <p><Link to={`/devices/${f.deviceId}`}>{f.deviceName}, {f.inventoryNo}</Link>, {f.location}</p>}</div>
        <span className="tags"><SeverityTag severity={f.severity} /><span className="tag">{FAULT_LABEL[f.status]}</span></span>
      </div>
      {f.description && <p className="text">{f.description}</p>}
      <p className="muted">Reported by {f.reporter}, {formatTime(f.createdAt)}{!manages && f.assignee && open && `. ${f.assignee} is on it`}</p>
      {!open && <p className="text"><strong>Fixed:</strong> {f.resolution}</p>}
      {manages && (
        <div className="actions no-print">
          {open ? <>
            <label className="inline">Assigned to <select value={f.assigneeId ?? ""} disabled={change.isPending} onChange={(e) => change.mutate({ assigneeId: Number(e.target.value) || null })}>
              <option value="">Nobody</option>{people.data?.filter((p) => p.id === f.assigneeId || (p.active && p.role !== "staff")).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            {f.status === "open" && <button className="button" disabled={change.isPending} onClick={() => change.mutate({ status: "in_progress" })}>Start work</button>}
            {!resolving && <button className="button" onClick={() => setResolving(true)}>Mark as fixed</button>}
          </> : <button className="button" disabled={change.isPending} onClick={() => change.mutate({ status: "open" })}>Reopen</button>}
        </div>
      )}
      {resolving && open && (
        <form className="stack" onSubmit={(e) => change.mutate({ status: "resolved", resolution: readForm(e).resolution! })}>
          <Field label="What did you do?"><textarea name="resolution" rows={2} maxLength={2000} required autoFocus /></Field>
          <p className="actions"><button className="button primary" disabled={change.isPending}>Save fix</button><button type="button" className="button" onClick={() => setResolving(false)}>Cancel</button></p>
        </form>
      )}
      <ErrorText error={change.error} />
    </li>
  );
}
