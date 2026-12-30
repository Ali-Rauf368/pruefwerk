import { z } from "zod";

const flag = z.enum(["true", "false"]).transform((v) => v === "true");
const timezone = z.string().refine((tz) => { try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; } }, "Unknown time zone");
const schema = z.object({
  NODE_ENV: z.string().default("development"),
  HOST: z.string().default("127.0.0.1"),
  PORT: z.coerce.number().int().min(0).max(65535).default(4800),
  DATABASE_PATH: z.string().min(1).default("data/pruefwerk.db"),
  TIMEZONE: timezone.default("Europe/Berlin"),
  COOKIE_SECURE: flag.optional(),
  TRUST_PROXY: flag.default(false),
});

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const parsed = schema.safeParse(env);
  if (!parsed.success) throw new Error(`Invalid configuration:\n${z.prettifyError(parsed.error)}`);
  const c = parsed.data;
  return {
    host: c.HOST, port: c.PORT, databasePath: c.DATABASE_PATH, timezone: c.TIMEZONE, trustProxy: c.TRUST_PROXY,
    cookieSecure: c.COOKIE_SECURE ?? c.NODE_ENV === "production",
  };
}
