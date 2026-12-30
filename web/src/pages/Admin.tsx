import { useState } from "react";
import { ROLES, type Role, type TeamMember } from "../../../shared/types.ts";
import { api, useAction, useApi, useLocations } from "../api.ts";
import { Await, count, ErrorText, Field, readForm, useCurrent, useTitle } from "../ui.tsx";

const ROLE_LABEL: Record<Role, string> = { staff: "Staff", technician: "Technician", admin: "Admin" };

export function Team() {
  useTitle("Team");
  const [link, setLink] = useState<{ name: string; url: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const show = (name: string, path: string) => { setCopied(false); setLink({ name, url: location.origin + path }); };
  const add = useAction(({ v }: { v: Record<string, string>; form: HTMLFormElement }) => api<{ path: string }>("/users", "POST", v), ({ path }, { v, form }) => { show(v.name!, path); form.reset(); });
  const renew = useAction((u: TeamMember) => api<{ path: string }>(`/users/${u.id}/link`, "POST"), ({ path }, u) => show(u.name, path));
  const change = useAction(({ id, ...body }: { id: number; role?: string; active?: boolean }) => api(`/users/${id}`, "PATCH", body));
  return (
    <div className="stack gap">
      <h1>Team</h1>
      {link && (
        <div className="notice good" role="status"><div className="stack"><p><strong>Send this link to {link.name}.</strong> It works once, for 7 days. It lets them choose a password.</p>
          <input readOnly value={link.url} aria-label="Link" onFocus={(e) => e.target.select()} />
          {navigator.clipboard && <p><button className="button" onClick={() => void navigator.clipboard.writeText(link.url).then(() => setCopied(true))}>{copied ? "Copied" : "Copy link"}</button></p>}</div></div>
      )}
      <ErrorText error={change.error ?? renew.error} />
      <Await query={useApi<TeamMember[]>("/users")}>{(users) => (
        <ul className="rows team">{users.map((u) => (
          <li key={u.id} className={u.active ? "" : "inactive"}>
            <span className="grow"><strong>{u.name}</strong><small>{u.email}{!u.active ? ", deactivated" : !u.joined ? ", hasn't joined yet" : ""}</small></span>
            <select aria-label={`Role of ${u.name}`} value={u.role} disabled={!u.active || change.isPending} onChange={(e) => change.mutate({ id: u.id, role: e.target.value })}>{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select>
            {u.active && <button className="button" disabled={renew.isPending} onClick={() => renew.mutate(u)}>New password link</button>}
            <button className="button" disabled={change.isPending} onClick={() => (!u.active || confirm(`Deactivate ${u.name}? They are signed out right away. Their entries stay.`)) && change.mutate({ id: u.id, active: !u.active })}>{u.active ? "Deactivate" : "Reactivate"}</button>
          </li>
        ))}</ul>
      )}</Await>
      <form className="stack form" onSubmit={(e) => add.mutate({ v: readForm(e), form: e.currentTarget })}>
        <h2>Add someone</h2>
        <div className="grid">
          <Field label="Name"><input name="name" maxLength={80} required /></Field>
          <Field label="Email"><input name="email" type="email" required /></Field>
          <Field label="Role"><select name="role">{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></Field>
        </div>
        <p className="muted">Staff can look up devices and report faults. Technicians also manage devices and inspections. Admins also manage the team.</p>
        <ErrorText error={add.error} />
        <p><button className="button primary" disabled={add.isPending}>Add and get link</button></p>
      </form>
      <Locations />
    </div>
  );
}

function Locations() {
  const save = useAction(({ id, name }: { id: number; name: string }) => api(`/locations/${id}`, "PUT", { name }));
  const remove = useAction((id: number) => api(`/locations/${id}`, "DELETE"));
  return (
    <section className="stack"><h2>Locations</h2>
      <ErrorText error={save.error ?? remove.error} />
      <Await query={useLocations()}>{(list) => list.length ? (
        <ul className="rows">{list.map((l) => (
          <li key={l.id}><span className="grow"><strong>{l.name}</strong><small>{count(l.deviceCount, "device")}</small></span>
            <button className="button" aria-label={`Rename ${l.name}`} onClick={() => { const name = prompt("New name", l.name)?.trim(); if (name && name !== l.name) save.mutate({ id: l.id, name }); }}>Rename</button>
            {l.deviceCount === 0 && <button className="button" aria-label={`Delete ${l.name}`} onClick={() => remove.mutate(l.id)}>Delete</button>}</li>
        ))}</ul>
      ) : <p className="muted">Locations are created when you add devices.</p>}</Await>
    </section>
  );
}

export function Account() {
  useTitle("Account");
  const { user } = useCurrent();
  const password = useAction(({ v }: { v: Record<string, string>; form: HTMLFormElement }) => api("/password", "POST", v), (_r, { form }) => form.reset());
  const logout = useAction(() => api("/logout", "POST"));
  return (
    <div className="stack gap form">
      <section className="stack"><h1>{user.name}</h1><p className="muted">{user.email}, {ROLE_LABEL[user.role]}</p><ErrorText error={logout.error} /><p><button className="button" onClick={() => logout.mutate()}>Sign out</button></p></section>
      <form className="stack" onSubmit={(e) => password.mutate({ v: readForm(e), form: e.currentTarget })}>
        <h2>Change password</h2>
        <input type="email" name="username" autoComplete="username" value={user.email} readOnly hidden />
        <Field label="Current password"><input name="currentPassword" type="password" autoComplete="current-password" required /></Field>
        <Field label="New password" hint="(at least 10 characters)"><input name="newPassword" type="password" autoComplete="new-password" minLength={10} required /></Field>
        <ErrorText error={password.error} />
        <p className="actions"><button className="button" disabled={password.isPending}>Change password</button><span role="status">{password.isSuccess && "Changed. Other devices are signed out."}</span></p>
      </form>
    </div>
  );
}
