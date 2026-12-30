import { Link } from "react-router";
import type { Dashboard } from "../../../shared/types.ts";
import { useApi } from "../api.ts";
import { Await, count, DeviceLink, KIND_LABEL, SeverityTag, Sticker, useCanManage, useTitle } from "../ui.tsx";

export function DashboardPage() {
  useTitle("Overview");
  const manages = useCanManage();
  return (
    <Await query={useApi<Dashboard>("/dashboard")}>{(d) => d.devices === 0 ? (
      <div className="stack"><h1>No devices yet</h1>
        <p className="muted">{manages ? "Add your first device, or import a list you already have." : "Your technician hasn't added any devices yet."}</p>
        {manages && <p className="actions"><Link className="button primary" to="/devices/new">Add device</Link><Link className="button" to="/tools">Import a list</Link></p>}
      </div>
    ) : (
      <div className="stack gap">
        <h1>{d.overdue ? `${count(d.overdue, "device")} overdue for inspection` : "All inspections are up to date"}</h1>
        <ul className="figures">
          <li><Link to="/devices?due=overdue"><b className={d.overdue ? "alert" : ""}>{d.overdue}</b>Overdue</Link></li>
          <li><Link to="/devices?due=soon"><b>{d.dueSoon}</b>Due in 30 days</Link></li>
          <li><Link to="/faults"><b>{d.openFaults}</b>Open faults</Link></li>
          <li><Link to="/devices?status=out_of_service"><b>{d.outOfService}</b>Out of service</Link></li>
          <li><Link to="/devices"><b>{d.devices.toLocaleString("en-GB")}</b>Devices</Link></li>
        </ul>
        <div className="split">
          <section><h2>Next inspections</h2>
            {d.nextInspections.length ? <ul className="rows">{d.nextInspections.map((i) => (
              <li key={`${i.deviceId}${i.kind}`}><Sticker dueOn={i.dueOn} /><DeviceLink id={i.deviceId} name={i.name} inventoryNo={i.inventoryNo} sub={i.location} /><small title={KIND_LABEL[i.kind]}>{i.kind === "service" ? "Service" : i.kind}</small></li>
            ))}</ul> : <p className="muted">No inspections are planned.</p>}
          </section>
          <section><h2>Faults to look at first</h2>
            {d.urgentFaults.length ? <ul className="rows">{d.urgentFaults.map((f) => (
              <li key={f.id}><DeviceLink id={f.deviceId} name={f.title} inventoryNo={f.deviceName} sub={f.location} /><SeverityTag severity={f.severity} /></li>
            ))}</ul> : <p className="muted">No open faults.</p>}
          </section>
        </div>
      </div>
    )}</Await>
  );
}
