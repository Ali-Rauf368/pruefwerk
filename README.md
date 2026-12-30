# Prüfwerk

A register for medical devices in clinics and care homes. It answers three questions: which device is due for inspection, which one is broken, and is this one safe to use right now?

- **Devices**: every device with its location, details, inspection plan and full history. Search and filter thousands of them.
- **Inspections**: plan STK, MTK, DGUV V3 and service dates. A passed inspection sets the next date. The coloured sticker shows month and year, like the one on the real device.
- **Faults**: anyone on the ward can scan the QR label with a phone and report a problem. Technicians assign it, fix it and write down what they did.
- **Labels and files**: print QR labels, import an existing list from CSV, export devices and inspections for Excel, print a device record or save it as PDF.
- **Team**: staff look up and report, technicians manage devices, admins manage people. New people and forgotten passwords are handled with a link that works once, so no email server is needed.

Prüfwerk helps you keep records. It doesn't decide which inspections the law or the manufacturer requires, and it hasn't been certified for regulatory use.

## Safety rules

These are enforced on the server and covered by tests:

- A fault marked *unsafe* or a failed inspection takes the device out of use at once.
- It can't go back into use while a safety fault is open or its last inspection of any type was failed.
- Inspections and history can't be changed or deleted. The database itself refuses.
- Retiring a device is final, and its record stays.
- If two people edit a device at the same time, the second is told instead of overwriting the first.

## Run it

Needs Node.js 24 or newer.

```bash
npm install
npm run seed       # optional: 120 invented devices and three demo accounts
npm run dev        # http://localhost:5180
```

Without demo data, the first person to open the app sets it up and becomes the admin. Do this before others can reach the address.

As in production: `npm run build && npm start`, then open http://localhost:4800. With Docker: `docker compose up --build`.

| Variable | Default | Meaning |
|---|---|---|
| `HOST`, `PORT` | `127.0.0.1`, `4800` | Address to listen on |
| `DATABASE_PATH` | `data/pruefwerk.db` | SQLite file, created on first start |
| `TIMEZONE` | `Europe/Berlin` | Decides when a due date has passed |
| `COOKIE_SECURE` | `true` in production | Send the session cookie over HTTPS only |
| `TRUST_PROXY` | `false` | Set to `true` only behind a reverse proxy |

QR labels contain the address you print them from, so print them from the final one. To back up a running app: `sqlite3 data/pruefwerk.db ".backup backup.db"`.

## How it is built

| Folder | Contents |
|---|---|
| `server/devices.ts` | Every rule about devices, inspections and faults, in one place |
| `server/` | Fastify API, sign-in, CSV import and export, SQLite with numbered migrations |
| `web/` | React app, built with Vite |
| `shared/` | Types, date and CSV logic used by both |

Node runs the TypeScript server directly, so there is no server build step and only six runtime packages.

`npm run bench` measures the API with 10,000 devices. On a four-core laptop, lists, search, device pages and the overview took 2 to 36 ms (median), and a full export about 220 ms.

## Tests

```bash
npm run typecheck
npm test             # rules, permissions, import and export
npm run test:e2e     # desktop and phone; first run: npx playwright install chromium
```
