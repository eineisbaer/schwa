// Allowing Schwa to see its shortcut and to paste. From macOS 27.3 the system no
// longer asks: Schwa opens the list in System Settings and says what to press.
import { test, expect, devices, type Page } from "@playwright/test";

test.use({
  ...devices["Desktop Safari"],
  viewport: { width: 1200, height: 800 },
});

interface System {
  access?: "none" | "limited" | "full";
  asked: number;
  opened: number;
  beside: boolean;
}

const system = (page: Page) =>
  page.evaluate(() => (window as unknown as { system: System }).system);

const setAccess = (page: Page, access: System["access"]) =>
  page.evaluate((access) => {
    (window as unknown as { system: System }).system.access = access;
  }, access);

const open = async (page: Page, query = "") => {
  await page.goto(`/preview.html?state=onboarding&lang=de${query}`);
  await page.getByRole("button", { name: "Weiter" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "Mikrofon",
  );
};

const steps = (page: Page) => page.getByRole("list", { name: "Anleitung" });

test("before 27.3 macOS asks", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Bedienungshilfen erlauben" }).click();
  await expect(page.getByText("Erlaubt", { exact: true })).toBeVisible();
  expect(await system(page)).toMatchObject({ asked: 1, opened: 0 });
});

test("from 27.3 the button opens the list and the steps stay until it is done", async ({
  page,
}) => {
  await open(page, "&override");
  await expect(page.getByText("Bedienungshilfen")).toHaveCount(0);
  await expect(steps(page)).toHaveCount(0);

  await page.getByRole("button", { name: /Einfügen erlauben/ }).click();
  await expect(steps(page).getByRole("listitem")).toHaveCount(3);
  await expect(steps(page)).toContainText("Systemschutz umgehen");
  expect(await system(page)).toMatchObject({
    asked: 0,
    opened: 1,
    beside: true,
  });

  // Coming back to read them must not take them away.
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForTimeout(1500);
  await expect(steps(page)).toBeVisible();
  await page
    .getByRole("button", { name: "Systemeinstellungen zeigen" })
    .click();
  expect((await system(page)).opened).toBe(2);

  await setAccess(page, "full");
  await expect(page.getByText("Erlaubt", { exact: true })).toBeVisible();
  await expect(steps(page)).toHaveCount(0);
  await expect.poll(async () => (await system(page)).beside).toBe(false);
});

test("chosen apps are not enough, and it says how to change that", async ({
  page,
}) => {
  await open(page, "&override");
  await page.getByRole("button", { name: /Einfügen erlauben/ }).click();
  await setAccess(page, "limited");
  await expect(page.getByText(/nur einzelne Apps/)).toBeVisible();
  await expect(steps(page)).toContainText("−");
  await expect(page.getByText("Erlaubt", { exact: true })).toHaveCount(0);

  await setAccess(page, "full");
  await expect(page.getByText("Erlaubt", { exact: true })).toBeVisible();
});

test("going on without it gives the window back", async ({ page }) => {
  await open(page, "&override");
  await page.getByRole("button", { name: /Einfügen erlauben/ }).click();
  await expect.poll(async () => (await system(page)).beside).toBe(true);
  await page.getByRole("button", { name: "Später" }).click();
  await expect.poll(async () => (await system(page)).beside).toBe(false);
});

test("the steps fit the narrow window beside System Settings", async ({
  page,
}) => {
  await page.setViewportSize({ width: 420, height: 700 });
  await open(page, "&override");
  await page.getByRole("button", { name: /Einfügen erlauben/ }).click();
  await expect(steps(page)).toBeVisible();
  const overflow = await page
    .locator("[data-onboarding]")
    .evaluate((node) => [
      node.scrollWidth - node.clientWidth,
      node.scrollHeight - node.clientHeight,
    ]);
  expect(overflow).toEqual([0, 0]);
});
