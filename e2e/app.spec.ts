import { expect, test as base, type Page } from "@playwright/test";
import { startServer } from "./server.ts";

const test = base.extend<{ demo: boolean }>({
  demo: [true, { option: true }],
  baseURL: async ({ demo }, use) => {
    const server = await startServer(demo);
    await use(server.url);
    await server.stop();
  },
});
async function signIn(page: Page, role: string) {
  const r = await page.request.post("/api/login", { data: { email: `${role}@example.com`, password: "demo-password-1" } });
  expect(r.status()).toBe(204);
}

test.describe("a new clinic", () => {
  test.use({ demo: false });
  test("is set up, gets its first device and invites a colleague", async ({ page, browser, baseURL }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/");
    await page.getByLabel("Clinic or care home").fill("Haus Sonne");
    await page.getByLabel("Your name").fill("Ada");
    await page.getByLabel("Email").fill("ada@example.com");
    await page.getByLabel("Password").fill("a long enough password");
    await page.getByRole("button", { name: "Create" }).click();
    await page.getByRole("link", { name: "Add device" }).click();
    await page.getByLabel("Name").fill("Patient lift");
    await page.getByLabel("Inventory number").fill("L-1");
    await page.getByRole("textbox", { name: "New location" }).fill("Ground floor");
    await page.getByLabel("DGUV V3, electrical check").check();
    await page.getByRole("button", { name: "Save device" }).click();
    await expect(page.getByRole("heading", { name: "Patient lift" })).toBeVisible();
    await expect(page.getByText("every 12 months")).toBeVisible();

    await page.getByRole("link", { name: "Team" }).click();
    await page.getByRole("textbox", { name: "Name", exact: true }).fill("Sue");
    await page.getByRole("textbox", { name: "Email" }).fill("sue@example.com");
    await page.getByRole("button", { name: "Add and get link" }).click();
    const link = await page.getByLabel("Link", { exact: true }).inputValue();
    const other = await browser.newContext({ baseURL: baseURL! });
    const sue = await other.newPage();
    await sue.goto(link);
    await sue.getByLabel("Password").fill("another long password");
    await sue.getByRole("button", { name: "Save and sign in" }).click();
    await expect(sue.getByRole("heading", { name: "All inspections are up to date" })).toBeVisible();
    await expect(sue.getByRole("link", { name: "Team" })).toHaveCount(0);
    await other.close();
    expect(errors).toEqual([]);
  });
});

test("staff scan a label and report an unsafe device, a technician fixes it", async ({ page, browser, baseURL }) => {
  await signIn(page, "technician");
  const device = await (await page.request.get("/api/devices/1")).json();
  for (const f of device.faults) await page.request.patch(`/api/faults/${f.id}`, { data: { status: "resolved", resolution: "ok" } });
  await page.request.post("/api/devices/1/status", { data: { status: "in_use", reason: "test" } });

  const context = await browser.newContext({ baseURL: baseURL! });
  const staff = await context.newPage();
  await signIn(staff, "staff");
  await staff.goto(`/d/${device.code}`);
  await expect(staff.getByRole("button", { name: "Record inspection" })).toHaveCount(0);
  await staff.getByRole("button", { name: "Report a fault" }).click();
  await staff.getByLabel("What is wrong?").fill("Sparks at the plug");
  await staff.getByText("Unsafe", { exact: true }).click();
  await staff.getByRole("button", { name: "Send report" }).click();
  await expect(staff.getByText("Do not use this device.")).toBeVisible();
  await context.close();

  await page.goto("/devices/1");
  await page.getByRole("button", { name: "Change status" }).click();
  await page.getByText("Put back into use", { exact: true }).click();
  await page.getByLabel("Reason").fill("Looks fine");
  await page.getByRole("button", { name: "Save status" }).click();
  await expect(page.getByRole("alert")).toContainText("A safety fault is still open");
  const fault = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Sparks at the plug" }) });
  await fault.getByRole("button", { name: "Mark as fixed" }).click();
  await fault.getByLabel("What did you do?").fill("Replaced the plug");
  await fault.getByRole("button", { name: "Save fix" }).click();
  await expect(fault.getByText("Resolved")).toBeVisible();
  await page.getByRole("button", { name: "Save status" }).click();
  await expect(page.getByText("Do not use this device.")).toBeHidden();
});

test("an inspection moves the due date", async ({ page }) => {
  await signIn(page, "technician");
  await page.goto("/devices?due=overdue");
  await page.locator(".device-link").first().click();
  await expect(page.locator(".plans .overdue").first()).toBeVisible();
  const before = await page.locator(".plans .overdue").count();
  await page.getByRole("button", { name: "Record inspection" }).click();
  await page.getByText("Passed", { exact: true }).first().click();
  await page.getByRole("button", { name: "Save inspection" }).click();
  await expect(page.locator(".plans .overdue")).toHaveCount(before - 1);
});

test("search, import and labels", async ({ page }) => {
  await signIn(page, "technician");
  await page.goto("/tools");
  const upload = (text: string) => page.getByLabel("CSV file").setInputFiles({ name: "list.csv", mimeType: "text/csv", buffer: Buffer.from(text) });
  await upload("inventory_no;name;location\nMG-00001;Copy;Storage\n");
  await expect(page.getByText("Row 2: Inventory number MG-00001 is already in use")).toBeVisible();
  await upload("inventory_no;name;location\nNEW-1;Ultrasound;Radiology\n");
  await page.getByRole("button", { name: "Import 1 device" }).click();
  await expect(page.getByText("1 device imported.")).toBeVisible();
  await page.getByLabel("Location").selectOption({ label: "Radiology (1)" });
  await expect(page.locator(".labels li")).toHaveCount(1);
  await expect(page.locator(".labels img")).toHaveAttribute("src", /^data:image/);
  await page.getByRole("link", { name: "Devices", exact: true }).click();
  await page.getByLabel("Search").fill("ultra");
  await expect(page.getByText("1 device", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/q=ultra/);
});

test("no page scrolls sideways", async ({ page }) => {
  await signIn(page, "admin");
  for (const path of ["/", "/devices", "/devices/1", "/devices/new", "/faults", "/tools", "/team", "/account"]) {
    await page.goto(path);
    await expect(page.locator("main h1")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), path).toBeLessThanOrEqual(0);
  }
});
