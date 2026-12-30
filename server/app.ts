import { existsSync } from "node:fs";
import { join } from "node:path";
import cookie from "@fastify/cookie";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyError } from "fastify";
import { ZodError } from "zod";
import { createAuth } from "./auth.ts";
import { localDate } from "../shared/dates.ts";
import type { Database } from "./db.ts";
import { Devices } from "./devices.ts";
import { HttpError } from "./errors.ts";
import { deviceRoutes } from "./routes.ts";

export interface AppOptions {
  db: Database;
  timezone: string;
  cookieSecure: boolean;
  trustProxy?: boolean;
  logger?: boolean;
  /** Attempts per minute to sign in to one account, or to confirm a password. */
  loginLimit?: number;
  /** Lowered in tests only. */
  passwordCost?: number;
  clock?: () => number;
  webRoot?: string;
}

export async function buildApp(options: AppOptions) {
  const { db, clock = Date.now, webRoot = join(import.meta.dirname, "../dist") } = options;
  const today = () => localDate(clock(), options.timezone);
  const app = Fastify({ logger: options.logger ?? false, trustProxy: options.trustProxy ?? false, bodyLimit: 64 * 1024 });
  // JSON only: a cross-site form can't send it.
  app.removeContentTypeParser("text/plain");

  app.setErrorHandler<FastifyError>((error, request, reply) => {
    if (error instanceof ZodError) {
      const issue = error.issues[0];
      return reply.code(400).send({ error: issue?.message ?? "Invalid request", field: issue?.path.join(".") || undefined });
    }
    const status = error.statusCode ?? 500;
    if (error instanceof HttpError || status < 500) return reply.code(status).send({ error: error.message });
    request.log.error(error);
    return reply.code(500).send({ error: "Something went wrong on our side" });
  });

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", "data:"], fontSrc: ["'self'"],
        objectSrc: ["'none'"], frameAncestors: ["'none'"], upgradeInsecureRequests: null,
      },
    },
    strictTransportSecurity: options.cookieSecure,
  });
  await app.register(cookie);
  await app.register(rateLimit, {
    max: 600, timeWindow: "1 minute",
    allowList: (request) => !request.url.startsWith("/api/"),
    errorResponseBuilder: (_request, context) => new HttpError(429, `Too many attempts. Try again in ${context.after}.`),
  });

  app.addHook("onRequest", async (request) => {
    const site = request.headers["sec-fetch-site"];
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method) && site && site !== "same-origin" && site !== "none") {
      throw new HttpError(403, "Cross-site request blocked");
    }
  });
  app.addHook("onSend", async (request, reply) => {
    if (request.url.startsWith("/api/") && !reply.hasHeader("cache-control")) reply.header("cache-control", "no-store");
  });

  const auth = createAuth(db, { cookieSecure: options.cookieSecure, loginLimit: options.loginLimit ?? 10, passwordCost: options.passwordCost, clock, today });
  app.get("/api/health", async () => {
    db.get("SELECT 1");
    return { status: "ok" };
  });
  await app.register(auth.publicRoutes);
  await app.register(async (secured) => {
    secured.addHook("onRequest", auth.requireUser);
    await secured.register(auth.memberRoutes);
    await secured.register(deviceRoutes({ devices: new Devices(db), clock, today, atLeast: auth.atLeast }));
  });

  const hasWeb = existsSync(join(webRoot, "index.html"));
  if (hasWeb) {
    await app.register(fastifyStatic, {
      root: webRoot,
      cacheControl: false,
      setHeaders: (response, path) => {
        // Files in assets/ have a content hash in their name.
        response.header("cache-control", path.includes("/assets/") ? "public, max-age=31536000, immutable"
          : "no-cache");
      },
    });
  }
  app.setNotFoundHandler((request, reply) => {
    const isPage = request.method === "GET" && !request.url.startsWith("/api/") && request.headers.accept?.includes("text/html");
    if (hasWeb && isPage) return reply.header("cache-control", "no-cache").sendFile("index.html");
    return reply.code(404).send({ error: "Not found" });
  });
  return app;
}
