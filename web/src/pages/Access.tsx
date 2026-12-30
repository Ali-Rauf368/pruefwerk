import type { ReactNode } from "react";
import { useNavigate } from "react-router";
import { api, useAction } from "../api.ts";
import { ErrorText, Field, readForm, useTitle } from "../ui.tsx";

const Shell = ({ title, text, children }: { title: string; text: string; children: ReactNode }) => (
  <main className="access"><p className="brand">Prüfwerk</p><div className="panel stack"><div><h1>{title}</h1><p className="muted">{text}</p></div>{children}</div></main>
);
const NewPassword = () => <Field label="Password" hint="(at least 10 characters)"><input name="password" type="password" autoComplete="new-password" minLength={10} required /></Field>;

export function Login({ organisation }: { organisation: string }) {
  useTitle("Sign in");
  const login = useAction((v: Record<string, string>) => api("/login", "POST", v));
  return (
    <Shell title="Sign in" text={organisation}>
      <form className="stack" onSubmit={(e) => login.mutate(readForm(e))}>
        <Field label="Email"><input name="email" type="email" autoComplete="email" required autoFocus /></Field>
        <Field label="Password"><input name="password" type="password" autoComplete="current-password" required /></Field>
        <ErrorText error={login.error} />
        <button className="button primary" disabled={login.isPending}>Sign in</button>
        <p className="muted">Forgot your password? Ask your admin for a new link.</p>
      </form>
    </Shell>
  );
}
export function Setup() {
  useTitle("Set up");
  const setup = useAction((v: Record<string, string>) => api("/setup", "POST", v));
  return (
    <Shell title="Set up Prüfwerk" text="You will be the first admin. You can invite your team next.">
      <form className="stack" onSubmit={(e) => setup.mutate(readForm(e))}>
        <Field label="Clinic or care home"><input name="organisation" maxLength={120} required autoFocus /></Field>
        <Field label="Your name"><input name="name" autoComplete="name" maxLength={80} required /></Field>
        <Field label="Email"><input name="email" type="email" autoComplete="email" required /></Field>
        <NewPassword />
        <ErrorText error={setup.error} />
        <button className="button primary" disabled={setup.isPending}>Create</button>
      </form>
    </Shell>
  );
}
export function Welcome() {
  useTitle("Choose a password");
  const navigate = useNavigate();
  const accept = useAction((v: Record<string, string>) => api("/welcome", "POST", { ...v, token: location.hash.slice(1) }), () => void navigate("/", { replace: true }));
  return (
    <Shell title="Choose a password" text="This link works once. After this you sign in with your email.">
      <form className="stack" onSubmit={(e) => accept.mutate(readForm(e))}>
        <NewPassword />
        <ErrorText error={accept.error} />
        <button className="button primary" disabled={accept.isPending}>Save and sign in</button>
      </form>
    </Shell>
  );
}
