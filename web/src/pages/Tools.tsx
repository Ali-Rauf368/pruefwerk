import { useQuery } from "@tanstack/react-query";
import { toDataURL } from "qrcode";
import { useState } from "react";
import type { ImportResult, Label } from "../../../shared/types.ts";
import { api, useAction, useLocations } from "../api.ts";
import { Await, count, ErrorText, Field, useCurrent, useTitle } from "../ui.tsx";

export function ToolsPage() {
  useTitle("Labels & files");
  return <div className="stack gap"><h1 className="no-print">Labels &amp; files</h1><Labels /><Import /><Export /></div>;
}

function Labels() {
  const [location, setLocation] = useState<string | null>(null);
  const locations = useLocations();
  const labels = useQuery({
    queryKey: ["labels", location],
    enabled: location !== null,
    queryFn: async () => Promise.all((await api<Label[]>(`/labels${location ? `?location=${location}` : ""}`)).map(async (l) => (
      { ...l, image: await toDataURL(`${window.location.origin}/d/${l.code}`, { margin: 0, width: 220, errorCorrectionLevel: "M" }) }))),
  });
  return (
    <section className="stack">
      <div className="no-print stack"><h2>QR labels</h2>
        <p className="muted">Stick a label on each device. Scanning it with a phone opens the device, ready to report a fault.</p>
        <div className="actions end">
          <Field label="Location"><select value={location ?? "none"} onChange={(e) => setLocation(e.target.value === "none" ? null : e.target.value)}>
            <option value="none">Choose a location</option><option value="">All locations (up to 500)</option>{locations.data?.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.deviceCount})</option>)}</select></Field>
          {labels.data && labels.data.length > 0 && <button className="button primary" onClick={() => window.print()}>Print {count(labels.data.length, "label")}</button>}
        </div>
      </div>
      {location !== null && <Await query={labels}>{(list) => list.length ? (
        <ul className="labels">{list.map((l) => <li key={l.id}><img src={l.image} alt="" /><span><strong>{l.inventoryNo}</strong>{l.name}</span></li>)}</ul>
      ) : <p className="muted">There are no devices here.</p>}</Await>}
    </section>
  );
}

function Import() {
  const [file, setFile] = useState<{ name: string; csv: string } | null>(null);
  const send = useAction((v: { csv: string; commit: boolean }) => api<ImportResult>("/import", "POST", v));
  const result = send.data;
  async function read(input: File | undefined) {
    send.reset(); setFile(null);
    if (!input) return;
    const bytes = await input.arrayBuffer();
    // Older Excel versions save Windows-1252 instead of UTF-8.
    let csv: string;
    try { csv = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { csv = new TextDecoder("windows-1252").decode(bytes); }
    setFile({ name: input.name, csv });
    send.mutate({ csv, commit: false });
  }
  return (
    <section className="stack no-print"><h2>Import devices</h2>
      <p className="muted">Choose a CSV file with the columns <code>inventory_no</code>, <code>name</code> and <code>location</code>. An export shows all other columns. Nothing is saved until you confirm.</p>
      <Field label="CSV file"><input type="file" accept=".csv,text/csv" onChange={(e) => void read(e.target.files?.[0])} /></Field>
      <ErrorText error={send.error} />
      {result?.imported && <div className="notice good" role="status"><p>{count(result.valid, "device")} imported.</p></div>}
      {result && !result.imported && (result.errors.length ? (
        <div className="notice bad" role="alert"><div><p><strong>Nothing was imported.</strong> Fix these rows and choose the file again.</p><ul>{result.errors.map((e) => <li key={e.row}>Row {e.row}: {e.message}</li>)}</ul></div></div>
      ) : result.valid === 0 ? <p>The file has no devices.</p> : (
        <div className="notice good"><p>{file?.name} is fine: {count(result.valid, "device")}.</p><button className="button primary" disabled={send.isPending} onClick={() => file && send.mutate({ csv: file.csv, commit: true })}>Import {count(result.valid, "device")}</button></div>
      ))}
    </section>
  );
}

function Export() {
  const { today } = useCurrent();
  const [from, setFrom] = useState(`${today.slice(0, 4)}-01-01`);
  const [to, setTo] = useState(today);
  return (
    <section className="stack no-print"><h2>Export</h2>
      <p><a className="button" href="/api/export/devices" download>Download all devices</a></p>
      <div className="actions end">
        <Field label="Inspections from"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="to"><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        {from && to && <a className="button" href={`/api/export/inspections?from=${from}&to=${to}`} download>Download inspections</a>}
      </div>
    </section>
  );
}
