// What a review found in the window, each done as a person would. Nothing is
// ever heard; what would be is noted down instead.
import { test, expect, devices, type Page } from "@playwright/test";

test.use({
  ...devices["Desktop Safari"],
  viewport: { width: 1200, height: 800 },
});

const WORKSHOP = "Werkstattgespräch Geigenbau";
const WORKSHOP_ID = 7;

interface Stretch {
  from: number;
  to?: number;
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const stretches: { from: number; to?: number }[] = [];
    const { play, pause } = HTMLMediaElement.prototype;
    HTMLMediaElement.prototype.play = function () {
      this.muted = true;
      stretches.push({ from: this.currentTime });
      return play.call(this);
    };
    HTMLMediaElement.prototype.pause = function () {
      const last = stretches[stretches.length - 1];
      if (last && !this.paused) last.to = this.currentTime;
      pause.call(this);
    };
    Object.assign(window, { stretches });
  });
});

const open = async (page: Page, query = "?lang=de") => {
  await page.goto(`/preview.html${query}`);
  await page.getByText(WORKSHOP).first().click();
  await expect(page.locator("[data-c]").first()).toBeVisible();
};

const invoke = <T>(page: Page, command: string, args: unknown) =>
  page.evaluate(
    ([command, args]) =>
      (
        window as unknown as {
          __TAURI_INTERNALS__: {
            invoke: (command: unknown, args: unknown) => Promise<unknown>;
          };
        }
      ).__TAURI_INTERNALS__.invoke(command, args),
    [command, args] as const,
  ) as Promise<T>;

const text = async (page: Page, command = "get_history_cues") => {
  const cues = await invoke<{ items: { text: string }[] } | null>(
    page,
    command,
    { id: WORKSHOP_ID },
  );
  return cues?.items.map((cue) => cue.text).join(" ") ?? "";
};

const word = (page: Page, shown: string) =>
  page.locator("[data-c]").getByText(shown, { exact: true }).first();

const card = (page: Page) => page.locator("section[data-review]");
const goThrough = async (page: Page) => {
  await page.getByRole("button", { name: /Durchgehen/ }).click();
  await expect(card(page)).toBeFocused();
};
const sentence = (page: Page) =>
  page.getByRole("textbox", { name: "Satz verbessern" });

/** Opens the sentence of a word and marks that word in it. */
const correct = async (page: Page, shown: string) => {
  await expect(async () => {
    await word(page, shown).dblclick();
    await expect(sentence(page)).toBeFocused({ timeout: 300 });
  }).toPass({ timeout: 5000 });
};

test("an editor that is open keeps its keys while going through", async ({
  page,
}) => {
  await open(page);
  await goThrough(page);
  await correct(page, "Fichte,");
  await expect(card(page)).toHaveCount(0);

  await page.keyboard.type("Tanne und");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.type(" x");
  await page.keyboard.press("Enter");
  await expect(sentence(page)).toHaveCount(0);
  await expect.poll(() => text(page)).toContain("die Tanne x, aus der");
  expect(await text(page)).not.toContain("@@ Mittenwald");
});

/** Writes the workshop talk again, as if its model had just been loaded. */
const rewrite = (page: Page) =>
  page.evaluate(async (id) => {
    const path = "/src/add/ordersStore.ts";
    const { useOrders } = await import(/* @vite-ignore */ path);
    useOrders
      .getState()
      .start({ again: id }, { model: "parakeet-ultra", speakers: false });
  }, WORKSHOP_ID);

const noEditing = async (page: Page) => {
  await expect(page.locator("[data-pencil]").first()).toBeHidden();
  await word(page, "Holz.").dblclick();
  await expect(sentence(page)).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(page.locator(".tx-field")).toHaveCount(0);
};

test("a rewrite saves the open editor and stops editing until it is done", async ({
  page,
}) => {
  await open(page);
  await correct(page, "Fichte,");
  await page.keyboard.type("Tanne");
  await rewrite(page);

  const why = page.getByText("Verbessern geht erst danach.");
  await expect(why).toBeVisible();
  await expect(sentence(page)).toHaveCount(0);
  // Typed before the job started, so it is part of the text it replaces.
  expect(await text(page)).toContain("die Tanne, aus der");
  await noEditing(page);
  await page.keyboard.press("Meta+z");
  expect(await text(page)).toContain("die Tanne, aus der");

  await expect(why).toBeHidden();
  expect(await text(page, "get_previous_cues")).toContain("die Tanne, aus der");
  await correct(page, "Holz.");
});

test("telling the voices apart stops editing too", async ({ page }) => {
  await open(page, "?lang=de&voices=off");
  await page.getByRole("button", { name: "Sprecher trennen" }).first().click();
  await expect(
    page.getByText("Verbessern geht erst, wenn die Sprecher getrennt sind."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /Durchgehen/ })).toHaveCount(0);
  await noEditing(page);

  await expect(page.getByRole("button", { name: /Durchgehen/ })).toBeVisible();
  await correct(page, "Fichte,");
});

/** Drops a file on the window and starts writing it. */
const addFile = async (page: Page, name: string) => {
  await page.evaluate(
    (path) =>
      (
        window as unknown as {
          preview: { emit: (event: string, payload: unknown) => unknown };
        }
      ).preview.emit("tauri://drag-drop", {
        paths: [path],
        position: { x: 1, y: 1 },
      }),
    `/Users/beispiel/${name}.mp3`,
  );
  await page.getByRole("button", { name: "Starten" }).click();
};

const heading = (page: Page) => page.getByRole("heading", { level: 1 });

test("a file that has been read leaves an open editor where it is", async ({
  page,
}) => {
  await open(page);
  await addFile(page, "Vortrag");
  await correct(page, "Fichte,");
  await page.waitForTimeout(2500);
  await expect(sentence(page)).toBeFocused();
  await expect(heading(page)).toContainText(WORKSHOP);
});

test("it opens only if nothing else was opened meanwhile", async ({ page }) => {
  await open(page);
  await addFile(page, "Vortrag");
  await page.getByText("Guten Tag, im Treppenhaus").first().click();
  await page.waitForTimeout(2500);
  await expect(heading(page)).toContainText("Guten Tag");

  await addFile(page, "Lesung");
  await expect(heading(page)).toContainText("Lesung");
});

test("undoing a delete leaves the transcription running", async ({ page }) => {
  await open(page, "?lang=de&still");
  const title = "Vorlesung 7: Gedächtnis und Vergessen";
  const progress = page.getByRole("progressbar", { name: title });
  await expect(progress).toBeVisible();
  await page.getByRole("button", { name: `„${title}“ löschen` }).click();
  await expect(progress).toHaveCount(0);
  await page.getByRole("button", { name: "Rückgängig" }).click();
  await expect(progress).toBeVisible();
});

test("Cmd+Z gets past a question that has dropped out", async ({ page }) => {
  await open(page);
  await goThrough(page);
  const first = card(page).getByText(/^1 von /);
  await page.keyboard.press("ArrowRight");
  await expect(first).toHaveCount(0);
  // What the card does when the text no longer has the place it would ask.
  await page.evaluate(async () => {
    const path = "/src/reader/review/reviewStore.ts";
    const { useReviewStore } = await import(/* @vite-ignore */ path);
    useReviewStore.getState().later([]);
  });
  await page.keyboard.press("Meta+z");
  await expect(first).toBeVisible();
});

test("Cmd+Z in the note field is about the typing", async ({ page }) => {
  await open(page);
  const notes = async () =>
    (
      await invoke<{ notes: unknown[] }>(page, "get_history_cues", {
        id: WORKSHOP_ID,
      })
    ).notes.length;
  const before = await notes();
  await goThrough(page);
  // Past the three names, to the laughter.
  for (let i = 0; i < 3; i += 1) await page.keyboard.press("ArrowRight");
  await expect(card(page).getByRole("heading")).toContainText("gelacht");
  await page.keyboard.press("Enter");
  await expect.poll(notes).toBe(before + 1);

  const field = card(page).getByRole("textbox");
  const question = await card(page).getByRole("heading").innerText();
  await field.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" x");
  await page.keyboard.press("Meta+z");
  await expect(card(page).getByRole("heading")).toHaveText(question);
  await expect(field).not.toHaveValue(/x$/);
  expect(await notes()).toBe(before + 1);
});

const stretches = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { stretches: Stretch[] }).stretches,
  );

for (const key of ["ArrowLeft", "Alt+ArrowRight", "ArrowDown"]) {
  test(`${key} stops the sound of a suggestion, not to play on`, async ({
    page,
  }) => {
    await open(page);
    await goThrough(page);
    await expect.poll(async () => (await stretches(page)).length).not.toBe(0);
    const started = (await stretches(page)).length;
    // ArrowDown is a key of the timeline.
    if (key === "ArrowDown") await page.getByRole("slider").focus();
    await page.keyboard.press(key);
    // Long before the stretch would have ended by itself.
    await expect
      .poll(async () => (await stretches(page)).at(-1)?.to, { timeout: 600 })
      .toBeDefined();
    await page.keyboard.press("Escape");
    await expect(card(page)).toHaveCount(0);
    expect(await stretches(page)).toHaveLength(started);
  });
}

test("undoing a merge of voices takes its note away", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "2 Sprecher" }).click();
  await page
    .getByRole("combobox", { name: /zusammenlegen mit/ })
    .first()
    .selectOption({ index: 1 });
  const note = page.getByText(/^Als .* zusammengelegt$/);
  await expect(note.first()).toBeVisible();
  await page.getByRole("button", { name: "Rückgängig" }).click();
  await expect(page.getByRole("button", { name: "2 Sprecher" })).toBeVisible();
  await expect(note).toHaveCount(0);
});

const paste = (page: Page, pasted: string) =>
  page.evaluate((pasted) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text", pasted);
    const event = { clipboardData, bubbles: true, cancelable: true };
    document.activeElement!.dispatchEvent(new ClipboardEvent("paste", event));
  }, pasted);

test("a link pasted while another is read is taken too", async ({ page }) => {
  await open(page);
  await paste(page, "https://beispiel.de/erstes");
  await expect(page.getByText("Link wird gelesen …")).toBeVisible();
  await paste(page, "https://beispiel.de/zweites");
  await expect(
    page.getByRole("textbox", { name: /Link einfügen/ }),
  ).toHaveValue(/erstes .*zweites/);
  // The preview calls every single link by the same name.
  await expect(
    page.getByRole("dialog").getByText("Leim aus Knochen"),
  ).toHaveCount(2);
});
