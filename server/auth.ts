import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Role, Session, TeamMember, User } from "../shared/types.ts";
import type { Database } from "./db.ts";
import { HttpError } from "./errors.ts";
import { hashPassword, verifyPassword } from "./passwords.ts";
import * as schema from "./schemas.ts";

declare module "fastify" {
  interface FastifyRequest { user: User }
}

const COOKIE = "session";
const HOUR = 3_600_000;
const SESSION_MS = 14 * 24 * HOUR;
const LINK_MS = 7 * 24 * HOUR;
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const newToken = () => randomBytes(32).toString("base64url");
const RANK: Record<Role, number> = { staff: 0, technician: 1, admin: 2 };

interface Options { cookieSecure: boolean; loginLimit: number; passwordCost?: number | undefined; clock: () => number; today: () => string }
type UserRow = User & { hash: string | null };
const USER = "SELECT u.id, u.name, u.email, u.role, u.password_hash AS hash FROM users u";

export function createAuth(db: Database, options: Options) {
  const cookieOptions = { path: "/", httpOnly: true, sameSite: "lax", secure: options.cookieSecure } as const;
  const { clock } = options;

  function startSession(reply: FastifyReply, userId: number) {
    const token = newToken();
    db.run("DELETE FROM sessions WHERE expires_at <= ?", clock());
    db.run("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)", hashToken(token), userId, clock() + SESSION_MS);
    reply.setCookie(COOKIE, token, { ...cookieOptions, maxAge: SESSION_MS / 1000 });
  }
  function currentUser(request: FastifyRequest): User | null {
    const token = request.cookies[COOKIE];
    const row = token && db.get<UserRow>(`${USER} JOIN sessions s ON s.user_id = u.id WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`, hashToken(token), clock());
    return row ? { id: row.id, name: row.name, email: row.email, role: row.role } : null;
  }
  async function requireUser(request: FastifyRequest) {
    const user = currentUser(request);
    if (!user) throw new HttpError(401, "Please sign in");
    request.user = user;
  }
  /** Allows this role and every role above it. */
  const atLeast = (role: Role) => async (request: FastifyRequest) => {
    if (RANK[request.user.role] < RANK[role]) throw new HttpError(403, "You don't have permission to do this");
  };
  const setupNeeded = () => !db.get("SELECT 1 FROM organisation");
  function createLink(userId: number) {
    const token = newToken();
    db.run("INSERT INTO password_links (user_id, token_hash, expires_at) VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET token_hash = excluded.token_hash, expires_at = excluded.expires_at",
      userId, hashToken(token), clock() + LINK_MS);
    // The browser never sends the part after # to a server, so the token stays out of logs.
    return { path: `/welcome#${token}` };
  }

  async function publicRoutes(app: FastifyInstance) {
    const perAddress = { config: { rateLimit: { max: options.loginLimit, timeWindow: "1 minute" } } };
    // Counted per account, because a whole clinic may share one address.
    const perAccount = { config: { rateLimit: {
      ...perAddress.config.rateLimit, hook: "preHandler" as const,
      keyGenerator: (request: FastifyRequest) => {
        const email = (request.body as { email?: unknown } | null)?.email;
        return `${request.ip} ${typeof email === "string" ? email.trim().toLowerCase().slice(0, 254) : ""}`;
      },
    } } };
    const decoyHash = await hashPassword(newToken(), options.passwordCost);

    app.get("/api/session", async (request): Promise<Session> => ({
      setupNeeded: setupNeeded(), organisation: db.get<{ name: string }>("SELECT name FROM organisation")?.name ?? null, today: options.today(), user: currentUser(request),
    }));
    // Works once: the first person to open a new installation becomes its admin.
    app.post("/api/setup", perAddress, async (request, reply) => {
      const body = schema.setup.parse(request.body);
      if (!setupNeeded()) throw new HttpError(409, "This installation is already set up");
      const hash = await hashPassword(body.password, options.passwordCost);
      db.transaction(() => {
        if (!setupNeeded()) throw new HttpError(409, "This installation is already set up");
        db.run("INSERT INTO organisation (id, name) VALUES (1, ?)", body.organisation);
        startSession(reply, db.run("INSERT INTO users (email, name, role, password_hash) VALUES (?, ?, 'admin', ?)", body.email, body.name, hash).id);
      });
      return reply.code(204).send();
    });
    app.post("/api/login", perAccount, async (request, reply) => {
      const body = schema.login.parse(request.body);
      const row = db.get<UserRow>(`${USER} WHERE u.email = ? AND u.active = 1`, body.email);
      const valid = await verifyPassword(body.password, row?.hash ?? decoyHash);
      if (!row?.hash || !valid) throw new HttpError(401, "Email or password is incorrect");
      startSession(reply, row.id);
      return reply.code(204).send();
    });
    app.post("/api/logout", async (request, reply) => {
      const token = request.cookies[COOKIE];
      if (token) db.run("DELETE FROM sessions WHERE token_hash = ?", hashToken(token));
      return reply.clearCookie(COOKIE, cookieOptions).code(204).send();
    });
    app.post("/api/welcome", perAddress, async (request, reply) => {
      const { token, password } = schema.acceptLink.parse(request.body);
      const find = () => db.get<{ userId: number }>(
        "SELECT p.user_id AS userId FROM password_links p JOIN users u ON u.id = p.user_id WHERE p.token_hash = ? AND p.expires_at > ? AND u.active = 1", hashToken(token), clock());
      const invalid = new HttpError(400, "This link has expired or was already used. Ask your admin for a new one.");
      if (!find()) throw invalid;
      const hash = await hashPassword(password, options.passwordCost);
      db.transaction(() => {
        const link = find();
        if (!link) throw invalid;
        db.run("DELETE FROM password_links WHERE user_id = ?", link.userId);
        db.run("UPDATE users SET password_hash = ? WHERE id = ?", hash, link.userId);
        db.run("DELETE FROM sessions WHERE user_id = ?", link.userId);
        startSession(reply, link.userId);
      });
      return reply.code(204).send();
    });
  }

  async function memberRoutes(app: FastifyInstance) {
    const admin = { preHandler: atLeast("admin") };
    app.post("/api/password", { config: { rateLimit: { max: options.loginLimit, timeWindow: "1 minute" } } }, async (request, reply) => {
      const body = schema.passwordChange.parse(request.body);
      const { id } = request.user;
      const { hash: old } = db.get<UserRow>(`${USER} WHERE u.id = ?`, id)!;
      if (!old || !(await verifyPassword(body.currentPassword, old))) throw new HttpError(400, "Current password is incorrect");
      const hash = await hashPassword(body.newPassword, options.passwordCost);
      db.transaction(() => {
        db.run("UPDATE users SET password_hash = ? WHERE id = ?", hash, id);
        db.run("DELETE FROM sessions WHERE user_id = ?", id);
        startSession(reply, id);
      });
      return reply.code(204).send();
    });
    app.get("/api/people", async () => db.all<{ active: number }>("SELECT id, name, role, active FROM users ORDER BY name").map((u) => ({ ...u, active: u.active === 1 })));
    app.get("/api/users", admin, async () => db.all<Omit<TeamMember, "active" | "joined"> & { active: number; joined: number }>(
      "SELECT id, name, email, role, active, password_hash IS NOT NULL AS joined FROM users ORDER BY active DESC, name").map((u) => ({ ...u, active: u.active === 1, joined: u.joined === 1 })));
    app.post("/api/users", admin, async (request, reply) => {
      const body = schema.newUser.parse(request.body);
      const link = db.transaction(() => {
        const added = db.run("INSERT INTO users (email, name, role) VALUES (?, ?, ?) ON CONFLICT (email) DO NOTHING", body.email, body.name, body.role);
        if (!added.changes) throw new HttpError(409, "Someone with this email is already on the team");
        return createLink(added.id);
      });
      return reply.code(201).send(link);
    });
    app.patch("/api/users/:id", admin, async (request, reply) => {
      const { id } = schema.idParams.parse(request.params);
      const change = schema.userChange.parse(request.body);
      db.transaction(() => {
        const user = db.get<{ role: Role; active: number }>("SELECT role, active FROM users WHERE id = ?", id);
        if (!user) throw new HttpError(404, "Person not found");
        const role = change.role ?? user.role, active = change.active ?? user.active === 1;
        db.run("UPDATE users SET role = ?, active = ? WHERE id = ?", role, active ? 1 : 0, id);
        if (!db.count("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1 AND password_hash IS NOT NULL")) {
          throw new HttpError(409, "At least one active admin is needed");
        }
        if (!active) {
          db.run("DELETE FROM sessions WHERE user_id = ?", id);
          db.run("DELETE FROM password_links WHERE user_id = ?", id);
        }
      });
      return reply.code(204).send();
    });
    app.post("/api/users/:id/link", admin, async (request) => {
      const { id } = schema.idParams.parse(request.params);
      if (!db.get("SELECT 1 FROM users WHERE id = ? AND active = 1", id)) throw new HttpError(404, "Person not found");
      return createLink(id);
    });
  }
  return { requireUser, atLeast, publicRoutes, memberRoutes };
}
