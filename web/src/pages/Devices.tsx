import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import type { DeviceRow, Page } from "../../../shared/types.ts";
import { useLocations, usePaged } from "../api.ts";
import { Await, count, DeviceLink, Field, Pager, StatusTag, Sticker, useCanManage, useTitle } from "../ui.tsx";

export function DevicesPage() {
  useTitle("Devices");
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get("q") ?? "");
  const locations = useLocations();
  const manages = useCanManage();
  const set = (key: string, value: string) => setParams((old) => {
    const next = new URLSearchParams(old);
    if (value) next.set(key, value); else next.delete(key);
    if (key !== "page") next.delete("page");
    return next;
  }, { replace: key === "q" });
  // Wait for a pause in typing before asking the server.
  useEffect(() => {
    if (search === (params.get("q") ?? "")) return;
    const timer = setTimeout(() => set("q", search), 250);
    return () => clearTimeout(timer);
  });
  const devices = usePaged<Page<DeviceRow>>(`/devices?${params}`);
  const select = (key: string, label: string, options: [string, string][]) => (
    <Field label={label}><select value={params.get(key) ?? ""} onChange={(e) => set(key, e.target.value)}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
  );
  return (
    <div className="stack">
      <div className="row"><h1>Devices</h1>{manages && <Link className="button primary" to="/devices/new">Add device</Link>}</div>
      <div className="filters">
        <Field label="Search"><input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, number, maker, serial" /></Field>
        {select("location", "Location", [["", "All locations"], ...(locations.data ?? []).map((l): [string, string] => [String(l.id), l.name])])}
        {select("status", "Status", [["", "All except retired"], ["in_use", "In use"], ["out_of_service", "Out of service"], ["retired", "Retired"]])}
        {select("due", "Inspection", [["", "Any"], ["overdue", "Overdue"], ["soon", "Due in 30 days"]])}
      </div>
      <Await query={devices}>{(d) => (
        <>
          <p className="muted" role="status">{count(d.total, "device")}</p>
          {d.total === 0 ? <p><button className="button" onClick={() => { setSearch(""); setParams({}); }}>Clear search and filters</button></p> : (
            <ul className={`rows devices${devices.isPlaceholderData ? " stale" : ""}`}>{d.items.map((x) => (
              <li key={x.id}>
                {x.nextDueOn && x.status !== "retired" ? <Sticker dueOn={x.nextDueOn} /> : <span className="sticker none"><span className="sr-only">No inspection planned</span></span>}
                <DeviceLink id={x.id} name={x.name} inventoryNo={x.inventoryNo} sub={[x.manufacturer, x.model].filter(Boolean).join(" ") || "no maker"} />
                <span className="where">{x.location}</span>
                <span className="tags">{x.openFaults > 0 && <span className="tag limited">{count(x.openFaults, "fault")}</span>}{x.status !== "in_use" && <StatusTag status={x.status} />}</span>
              </li>
            ))}</ul>
          )}
          <Pager page={d.page} total={d.total} onPage={(p) => set("page", String(p))} />
        </>
      )}</Await>
    </div>
  );
}
