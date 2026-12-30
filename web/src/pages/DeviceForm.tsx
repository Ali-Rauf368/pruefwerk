import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { addMonths } from "../../../shared/dates.ts";
import { KINDS, type Device, type Kind, type Location, type Plan } from "../../../shared/types.ts";
import { api, useAction, useApi, useLocations } from "../api.ts";
import { Await, ErrorText, Field, KIND_LABEL, readForm, useCurrent, useTitle } from "../ui.tsx";

const DEFAULT_MONTHS: Record<Kind, number> = { STK: 24, MTK: 24, DGUV: 12, service: 12 };

export function DeviceForm() {
  const { id } = useParams();
  const locations = useLocations();
  const device = useApi<Device>(`/devices/${id}`, !!id);
  if (!id) return <Await query={locations}>{(l) => <Form locations={l} />}</Await>;
  return <Await query={locations}>{(l) => <Await query={device}>{(d) => <Form locations={l} device={d} />}</Await>}</Await>;
}

function Form({ locations, device }: { locations: Location[]; device?: Device }) {
  const title = device ? `Edit ${device.name}` : "Add device";
  useTitle(title);
  const { today } = useCurrent();
  const navigate = useNavigate();
  // Remember the version being edited, even if fresher data arrives while typing.
  const [version] = useState(device?.version);
  const [plans, setPlans] = useState<Plan[]>(device?.plans ?? []);
  const [locationId, setLocationId] = useState(String(device?.locationId ?? (locations.length ? "" : "new")));
  const save = useAction(async (v: Record<string, string>) => {
    const location = locationId === "new" ? (await api<{ id: number }>("/locations", "POST", { name: v.newLocation })).id : Number(locationId);
    const fields = { inventoryNo: v.inventoryNo, name: v.name, manufacturer: v.manufacturer, model: v.model, serial: v.serial, notes: v.notes, purchasedOn: v.purchasedOn || null, locationId: location };
    if (!device) return api<{ id: number }>("/devices", "POST", { fields, plans });
    await api(`/devices/${device.id}`, "PUT", { version, fields, plans });
    return { id: device.id };
  }, ({ id }) => void navigate(`/devices/${id}`, { replace: true }));
  const change = (kind: Kind, part: Partial<Plan>) => setPlans(plans.map((p) => (p.kind === kind ? { ...p, ...part } : p)));
  const input = (name: keyof Device & string, label: string, max: number, required = false) => (
    <Field label={label} {...(!required && { hint: "(optional)" })}><input name={name} defaultValue={String(device?.[name] ?? "")} maxLength={max} required={required} /></Field>
  );
  return (
    <form className="stack gap form" onSubmit={(e) => save.mutate(readForm(e))}>
      <h1>{title}</h1>
      <section className="grid">
        {input("name", "Name", 120, true)}{input("inventoryNo", "Inventory number", 40, true)}
        {input("manufacturer", "Manufacturer", 120)}{input("model", "Model", 120)}{input("serial", "Serial number", 80)}
        <Field label="Purchased" hint="(optional)"><input name="purchasedOn" type="date" defaultValue={device?.purchasedOn ?? ""} /></Field>
        <Field label="Location"><select value={locationId} onChange={(e) => setLocationId(e.target.value)} required>
          <option value="" disabled>Choose a location</option>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}<option value="new">New location…</option></select></Field>
        {locationId === "new" && <Field label="New location"><input name="newLocation" maxLength={80} required /></Field>}
      </section>
      <section className="stack"><h2>Inspection plan</h2>
        <p className="muted">Check the manufacturer's instructions for which inspections this device needs and how often.</p>
        {KINDS.map((kind) => {
          const plan = plans.find((p) => p.kind === kind);
          return (
            <div key={kind} className="plan-row">
              <label className="check"><input type="checkbox" checked={!!plan} onChange={(e) => setPlans(e.target.checked
                ? [...plans, { kind, intervalMonths: DEFAULT_MONTHS[kind], nextDueOn: addMonths(today, DEFAULT_MONTHS[kind]) }] : plans.filter((p) => p.kind !== kind))} />{KIND_LABEL[kind]}</label>
              {plan && <>
                <Field label="Every (months)"><input type="number" min={1} max={120} required value={plan.intervalMonths || ""} onChange={(e) => change(kind, { intervalMonths: Number(e.target.value) })} /></Field>
                <Field label="Next due"><input type="date" required value={plan.nextDueOn} onChange={(e) => change(kind, { nextDueOn: e.target.value })} /></Field>
              </>}
            </div>
          );
        })}
      </section>
      <Field label="Notes" hint="(optional)"><textarea name="notes" rows={3} maxLength={2000} defaultValue={device?.notes} /></Field>
      <ErrorText error={save.error} />
      <p className="actions"><button className="button primary" disabled={save.isPending}>Save device</button><button type="button" className="button" onClick={() => void navigate(-1)}>Cancel</button></p>
    </form>
  );
}
