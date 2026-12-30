import { useEffect, useState } from "react";
import { Link, Navigate, useParams } from "react-router";
import { KINDS, SEVERITIES, type Device, type DeviceStatus } from "../../../shared/types.ts";
import { api, useAction, useApi } from "../api.ts";
import { Await, ErrorText, Field, formatDate, formatTime, KIND_LABEL, readForm, SEVERITY_LABEL, StatusTag, Sticker, useCanManage, useCurrent, useTitle } from "../ui.tsx";
import { FaultCard } from "./Faults.tsx";

export function ScannedLabel() {
  const { code } = useParams();
  return <Await query={useApi<{ id: number }>(`/labels/${encodeURIComponent(code!)}`)}>{({ id }) => <Navigate to={`/devices/${id}`} replace />}</Await>;
}

export function DevicePage() {
  const { id } = useParams();
  return <Await query={useApi<Device>(`/devices/${id}`)}>{(d) => <Details device={d} />}</Await>;
}

type Panel = "fault" | "inspection" | "status" | null;
function Details({ device: d }: { device: Device }) {
  useTitle(`${d.name} ${d.inventoryNo}`);
  const manages = useCanManage();
  const { organisation, today } = useCurrent();
  const [panel, setPanel] = useState<Panel>(null);
  const [showAll, setShowAll] = useState(false);
  // A printed record must be complete.
  useEffect(() => {
    const all = () => setShowAll(true);
    window.addEventListener("beforeprint", all);
    return () => window.removeEventListener("beforeprint", all);
  }, []);
  const toggle = (p: Panel) => setPanel(panel === p ? null : p);
  const close = () => setPanel(null);
  const active = d.status !== "retired";
  const facts: [string, string][] = [
    ["Location", d.location], ["Manufacturer", d.manufacturer], ["Model", d.model], ["Serial number", d.serial], ["Purchased", d.purchasedOn ? formatDate(d.purchasedOn) : ""], ["Notes", d.notes],
  ];
  return (
    <div className="stack gap">
      <p className="print-only">{organisation}, device record printed on {formatDate(today)}</p>
      <section className="stack">
        <div className="row top"><div><h1>{d.name}</h1><p className="number">{d.inventoryNo}</p></div><StatusTag status={d.status} /></div>
        {d.status === "out_of_service" && <div className="notice bad"><p><strong>Do not use this device.</strong> {d.blockers.length ? `${d.blockers.join(". ")}.` : "A technician can put it back into use."}</p></div>}
        {active && (
          <p className="actions no-print">
            <button className="button primary" aria-expanded={panel === "fault"} onClick={() => toggle("fault")}>Report a fault</button>
            {manages && <>
              <button className="button" aria-expanded={panel === "inspection"} onClick={() => toggle("inspection")}>Record inspection</button>
              <button className="button" aria-expanded={panel === "status"} onClick={() => toggle("status")}>Change status</button>
              <Link className="button" to={`/devices/${d.id}/edit`}>Edit</Link>
              <button className="button" onClick={() => { setShowAll(true); setTimeout(() => window.print()); }}>Print record</button>
            </>}
          </p>
        )}
        {panel === "fault" && <FaultForm id={d.id} close={close} />}
        {panel === "inspection" && <InspectionForm device={d} close={close} />}
        {panel === "status" && <StatusForm device={d} close={close} />}
      </section>
      <div className="split">
        <section><h2>Inspections</h2>
          {d.plans.length === 0 ? <p className="muted">No inspections are planned.</p> : (
            <ul className="plans">{d.plans.map((p) => <li key={p.kind}><Sticker dueOn={p.nextDueOn} large /><span><strong>{KIND_LABEL[p.kind]}</strong><small>{formatDate(p.nextDueOn)}, every {p.intervalMonths} months</small></span></li>)}</ul>
          )}
        </section>
        <section><h2>Details</h2><dl className="facts">{facts.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></section>
      </div>
      {d.faults.length > 0 && <section><h2>Faults</h2><ul className="stack">{d.faults.map((f) => <FaultCard key={f.id} fault={f} onDevicePage />)}</ul></section>}
      {d.inspections.length > 0 && (
        <section><h2>Past inspections</h2>
          <ul className="rows">{(showAll ? d.inspections : d.inspections.slice(0, 5)).map((i) => (
            <li key={i.id}><span className={`tag ${i.passed ? "in_use" : "safety"}`}>{i.passed ? "Passed" : "Failed"}</span><span className="grow"><strong>{KIND_LABEL[i.kind]}</strong><small>{formatDate(i.performedOn)}, {i.by}{i.note && `: ${i.note}`}</small></span></li>
          ))}</ul>
        </section>
      )}
      <section><h2>History</h2>
        <ol className="history">{(showAll ? d.history : d.history.slice(0, 5)).map((h) => <li key={h.id}><span>{h.text}</span><small>{h.by}, {formatTime(h.at)}</small></li>)}</ol>
        {!showAll && (d.history.length > 5 || d.inspections.length > 5) && <button className="link no-print" onClick={() => setShowAll(true)}>Show everything</button>}
      </section>
    </div>
  );
}

function FaultForm({ id, close }: { id: number; close: () => void }) {
  const send = useAction((v: Record<string, string>) => api(`/devices/${id}/faults`, "POST", v), close);
  const help = { safety: "Could hurt someone. The device is taken out of use right away.", limited: "Usable, but something doesn't work.", minor: "Can wait." };
  return (
    <form className="panel stack" onSubmit={(e) => send.mutate(readForm(e))}>
      <h2>Report a fault</h2>
      <Field label="What is wrong?"><input name="title" maxLength={120} required autoFocus /></Field>
      <fieldset className="choices"><legend>How bad is it?</legend>
        {SEVERITIES.map((s) => <label key={s}><input type="radio" name="severity" value={s} required /><span><strong>{SEVERITY_LABEL[s]}</strong><small>{help[s]}</small></span></label>)}
      </fieldset>
      <Field label="More details" hint="(optional)"><textarea name="description" maxLength={2000} rows={3} /></Field>
      <ErrorText error={send.error} />
      <p className="actions"><button className="button primary" disabled={send.isPending}>Send report</button><button type="button" className="button" onClick={close}>Cancel</button></p>
    </form>
  );
}
function InspectionForm({ device, close }: { device: Device; close: () => void }) {
  const { today } = useCurrent();
  const [passed, setPassed] = useState<boolean | null>(null);
  const send = useAction((v: Record<string, string>) => api(`/devices/${device.id}/inspections`, "POST", { kind: v.kind, performedOn: v.performedOn, note: v.note, passed }), close);
  return (
    <form className="panel stack" onSubmit={(e) => send.mutate(readForm(e))}>
      <h2>Record inspection</h2>
      <div className="split tight">
        <Field label="Type"><select name="kind" defaultValue={device.plans[0]?.kind}>{KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select></Field>
        <Field label="Date"><input name="performedOn" type="date" defaultValue={today} max={today} required /></Field>
      </div>
      <fieldset className="choices two"><legend>Result</legend>
        <label><input type="radio" name="result" required onChange={() => setPassed(true)} /><span><strong>Passed</strong><small>The next due date is set for you.</small></span></label>
        <label><input type="radio" name="result" required onChange={() => setPassed(false)} /><span><strong>Failed</strong><small>The device is taken out of use.</small></span></label>
      </fieldset>
      <Field label={passed === false ? "What failed?" : "Note"} {...(passed !== false && { hint: "(optional)" })}><textarea name="note" rows={3} maxLength={2000} required={passed === false} /></Field>
      <p className="muted">Inspections can't be changed later. If you make a mistake, record it again.</p>
      <ErrorText error={send.error} />
      <p className="actions"><button className="button primary" disabled={send.isPending}>Save inspection</button><button type="button" className="button" onClick={close}>Cancel</button></p>
    </form>
  );
}
function StatusForm({ device, close }: { device: Device; close: () => void }) {
  const send = useAction((v: Record<string, string>) => api(`/devices/${device.id}/status`, "POST", v), close);
  const options: [DeviceStatus, string, string][] = [
    device.status === "in_use" ? ["out_of_service", "Take out of service", "Nobody should use it for now."] : ["in_use", "Put back into use", "Only possible once safety faults and failed inspections are cleared."],
    ["retired", "Retire", "Final. The record stays, but it can't be used again."],
  ];
  return (
    <form className="panel stack" onSubmit={(e) => send.mutate(readForm(e))}>
      <h2>Change status</h2>
      <fieldset className="choices two"><legend>New status</legend>
        {options.map(([v, l, h]) => <label key={v}><input type="radio" name="status" value={v} required /><span><strong>{l}</strong><small>{h}</small></span></label>)}
      </fieldset>
      <Field label="Reason"><input name="reason" maxLength={300} required /></Field>
      <ErrorText error={send.error} />
      <p className="actions"><button className="button primary" disabled={send.isPending}>Save status</button><button type="button" className="button" onClick={close}>Cancel</button></p>
    </form>
  );
}
