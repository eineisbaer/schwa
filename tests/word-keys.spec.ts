// Moving through the preview's text word by word with the keyboard, as a person
// would. Nothing is ever heard; what would be is noted down instead.
import { test, expect, devices, type Page } from "@playwright/test";

// The app's window is a WebKit one.
test.use({
  ...devices["Desktop Safari"],
  viewport: { width: 1200, height: 800 },
});

const WORKSHOP = "Werkstattgespräch Geigenbau";
const WORKSHOP_ID = 7;
const CALL = "Guten Tag, im Treppenhaus";

interface Stretch {
  from: number;
  to?: number;
}

interface Cue {
  start_ms: number;
  end_ms: number;
  text: string;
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

const open = async (page: Page, title: string, query = "?lang=de") => {
  await page.goto(`/preview.html${query}`);
  await page.getByText(title).first().click();
  await expect(page.locator("[data-c]").first()).toBeVisible();
};

const played = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { stretches: Stretch[] }).stretches,
  );

const forget = (page: Page) =>
  page.evaluate(() => {
    (window as unknown as { stretches: Stretch[] }).stretches.length = 0;
  });

/** Waits until what was started has stopped, and returns the last stretch. */
const heard = async (page: Page) => {
  await expect.poll(async () => (await played(page)).at(-1)?.to).toBeDefined();
  return (await played(page)).at(-1) as Required<Stretch>;
};

const cues = (page: Page, id = WORKSHOP_ID) =>
  page.evaluate(
    (id) =>
      (
        window as unknown as {
          __TAURI_INTERNALS__: {
            invoke: (
              command: string,
              args: unknown,
            ) => Promise<{ items: Cue[] }>;
          };
        }
      ).__TAURI_INTERNALS__.invoke("get_history_cues", { id }),
    id,
  );

const textOf = async (page: Page, count: number, from = 0) =>
  (await cues(page)).items
    .slice(from, from + count)
    .map((cue) => cue.text)
    .join(" ");

const marked = (page: Page) => page.locator(".tx-marked");
const field = (page: Page) =>
  page.getByRole("textbox", { name: "Wort verbessern" });

// Not `innerText`, which is empty for text that is still off screen.
const said = async (page: Page) =>
  (await page.locator(".tx-spoken").textContent())!;

const press = async (page: Page, key: string, times = 1) => {
  for (let i = 0; i < times; i += 1) await page.keyboard.press(key);
};

/** Goes to the word `steps` behind the first one. */
const goTo = async (page: Page, steps: number) => {
  await press(page, "ArrowRight", steps + 1);
  await heard(page);
};

const word = (page: Page, text: string) =>
  page.locator("[data-c]").getByText(text, { exact: true }).first();

/** Clicks a word until it is hit. */
const click = async (page: Page, text: string) => {
  // Text is laid out as it comes near, which moves it after the aim was taken.
  await expect(async () => {
    await word(page, text).click();
    await expect(page.locator(".tx-marked, .tx-kept")).toHaveText(text, {
      timeout: 300,
    });
  }).toPass({ timeout: 5000 });
};

/** Marks a word and stands still at it: clicked, opened and left again. */
const stopAt = async (page: Page, text: string) => {
  await click(page, text);
  await press(page, "Enter");
  await press(page, "Escape");
  await expect(marked(page)).toHaveText(text);
};

test("the first arrow marks the first word on screen and plays just it", async ({
  page,
}) => {
  await open(page, WORKSHOP);
  await press(page, "ArrowRight");
  await expect(marked(page)).toHaveText("Läuft");
  const [first] = (await cues(page)).items;
  const stretch = await heard(page);
  expect(stretch.from).toBeCloseTo(first.start_ms / 1000 - 0.05, 2);
  expect(stretch.to).toBeGreaterThanOrEqual(first.end_ms / 1000);
  expect(stretch.to).toBeLessThan(first.end_ms / 1000 + 0.15);
  await page.waitForTimeout(500);
  expect(await played(page)).toHaveLength(1);
});

test("left and right cross sentences, pauses and passages", async ({
  page,
}) => {
  await open(page, WORKSHOP);
  await goTo(page, 2);
  await expect(marked(page)).toHaveText("Gerät?");
  await press(page, "ArrowRight");
  await expect(marked(page)).toHaveText("Gut,");
  // "an." stands before a pause "(4)", which is no word.
  await press(page, "ArrowRight", 4);
  await expect(marked(page)).toHaveText("an.");
  await press(page, "ArrowRight");
  await expect(marked(page)).toHaveText("Wir");
  await press(page, "ArrowLeft");
  await expect(marked(page)).toHaveText("an.");
  await expect(marked(page)).toHaveCount(1);
});

test("the text ends at its first and its last word", async ({ page }) => {
  await open(page, CALL);
  await goTo(page, 0);
  await press(page, "ArrowLeft");
  await expect(marked(page)).toHaveText("Guten");

  await stopAt(page, "Dank.");
  await forget(page);
  await press(page, "ArrowRight", 3);
  await expect(marked(page)).toHaveText("Dank.");
  await heard(page);
  await press(page, "ArrowLeft");
  await expect(marked(page)).toHaveText("Vielen");
});

test("quick presses play the new word, a held key the last one", async ({
  page,
}) => {
  await open(page, WORKSHOP);
  await press(page, "ArrowRight", 4);
  const { items } = await cues(page);
  const stretch = await heard(page);
  expect(stretch.from).toBeCloseTo(items[3].start_ms / 1000 - 0.05, 2);
  expect(stretch.to).toBeLessThan(items[3].end_ms / 1000 + 0.15);

  await forget(page);
  for (let i = 0; i < 6; i += 1) {
    await page.keyboard.down("ArrowRight");
    await page.waitForTimeout(40);
  }
  await page.waitForTimeout(600);
  // The first press plays at once, the repeats move in silence.
  expect(await played(page)).toHaveLength(1);
  await page.keyboard.up("ArrowRight");
  await expect(marked(page)).toHaveText("sitzen");
  const last = await heard(page);
  expect(await played(page)).toHaveLength(2);
  expect(last.from).toBeCloseTo(items[9].start_ms / 1000 - 0.05, 2);
});

test("Enter, typing over and Enter again replace the word", async ({
  page,
}) => {
  await open(page, WORKSHOP);
  await goTo(page, 2);
  const before = await cues(page);
  const line = await page.locator(".tx-words").nth(1).boundingBox();
  await press(page, "Enter");
  await expect(field(page)).toHaveText("Gerät");
  expect(await page.evaluate(() => getSelection()!.toString())).toBe("Gerät");
  // Nothing moves when the word becomes a field.
  expect((await page.locator(".tx-words").nth(1).boundingBox())!.y).toBe(
    line!.y,
  );

  await page.keyboard.type("Band");
  await press(page, "Enter");
  await expect(field(page)).toHaveCount(0);
  await expect(marked(page)).toHaveText("Band?");
  const after = await cues(page);
  expect(after.items[2]).toEqual({ ...before.items[2], text: "Band?" });
  expect(after.items[3]).toEqual(before.items[3]);

  await press(page, "ArrowRight");
  await expect(marked(page)).toHaveText("Gut,");
});

test("inside the field the arrows go to the ends and stay in it", async ({
  page,
}) => {
  await open(page, WORKSHOP);
  await goTo(page, 2);
  await press(page, "Enter");
  await press(page, "ArrowLeft");
  await page.keyboard.type("A");
  await expect(field(page)).toHaveText("AGerät");
  await press(page, "ArrowRight");
  await page.keyboard.type("B");
  await expect(field(page)).toHaveText("AGBerät");
  await press(page, "ArrowRight", 20);
  await page.keyboard.type("C");
  await press(page, "ArrowLeft", 20);
  await page.keyboard.type("D");
  await expect(field(page)).toHaveText("DAGBerätC");
  await expect(field(page)).toBeFocused();
  await press(page, "Escape");

  await press(page, "Enter");
  await press(page, "ArrowRight");
  await page.keyboard.type("s");
  await expect(field(page)).toHaveText("Geräts");
});

test("Esc gives the old word back", async ({ page }) => {
  await open(page, WORKSHOP);
  await goTo(page, 2);
  await press(page, "Enter");
  await page.keyboard.type("Unsinn");
  await press(page, "Escape");
  await expect(field(page)).toHaveCount(0);
  await expect(marked(page)).toHaveText("Gerät?");
  expect(await textOf(page, 3)).toBe("Läuft das Gerät?");
  await press(page, "ArrowLeft");
  await expect(marked(page)).toHaveText("das");
});

test("Cmd+Z takes a change back", async ({ page }) => {
  await open(page, WORKSHOP);
  await goTo(page, 2);
  await press(page, "Enter");
  await page.keyboard.type("Band");
  await press(page, "Enter");
  await expect(marked(page)).toHaveText("Band?");
  await press(page, "Meta+z");
  await expect(marked(page)).toHaveText("Gerät?");
  await expect.poll(() => textOf(page, 3)).toBe("Läuft das Gerät?");
  await press(page, "Meta+Shift+z");
  await expect(marked(page)).toHaveText("Band?");
});

test("an emptied word goes, and the next one is marked", async ({ page }) => {
  await open(page, WORKSHOP);
  await goTo(page, 1);
  await press(page, "Enter");
  await press(page, "Backspace");
  await press(page, "Enter");
  await expect(marked(page)).toHaveText("Gerät?");
  await expect.poll(() => textOf(page, 2)).toBe("Läuft Gerät?");

  // The full stop of a removed word goes to the one before it.
  await press(page, "ArrowRight", 5);
  await expect(marked(page)).toHaveText("an.");
  await press(page, "Enter");
  await press(page, "Backspace");
  await press(page, "Enter");
  await expect(marked(page)).toHaveText("Wir");
  await expect.poll(() => textOf(page, 3, 3)).toBe("dann fangen wir.");

  await press(page, "Meta+z");
  await expect.poll(() => textOf(page, 4, 3)).toBe("dann fangen wir an.");
});

test("a word next to a pause keeps the pause", async ({ page }) => {
  await open(page, WORKSHOP);
  await goTo(page, 7);
  await expect(marked(page)).toHaveText("an.");
  await press(page, "Enter");
  await expect(field(page)).toHaveText("an");
  await page.keyboard.type("los");
  await press(page, "Enter");
  await expect(page.locator(".tx-words").first()).toContainText("wir los. (4)");
});

test("names and stressed syllables survive", async ({ page }) => {
  await open(page, WORKSHOP);
  await click(page, "Meister");
  await press(page, "Enter");
  await expect(field(page)).toHaveText("Meister");
  await page.keyboard.type("Geigenbauer");
  await press(page, "Enter");
  await expect
    .poll(async () => (await cues(page)).items.map((cue) => cue.text))
    .toContain("@@ Geigenbauer");

  // "Daran halte ich mich _nicht_ mehr."
  await stopAt(page, "Daran");
  await press(page, "ArrowRight", 4);
  await press(page, "Enter");
  await expect(field(page)).toHaveText("_nicht_");
  await page.keyboard.type("_nie_mals");
  await press(page, "Enter");
  await expect
    .poll(async () => (await cues(page)).items.map((cue) => cue.text))
    .toContain("_nie_mals");
});

test("clicking elsewhere saves, and only saves", async ({ page }) => {
  await open(page, WORKSHOP);
  await goTo(page, 2);
  await press(page, "Enter");
  await page.keyboard.type("Band");
  await forget(page);
  await word(page, "Werkstatt,").click();
  await expect(field(page)).toHaveCount(0);
  await expect.poll(() => textOf(page, 3)).toBe("Läuft das Band?");
  expect(await played(page)).toHaveLength(0);
});

test("a click marks, Space plays on from the marked word", async ({ page }) => {
  await open(page, WORKSHOP);
  await goTo(page, 3);
  const { items } = await cues(page);
  await forget(page);
  await press(page, " ");
  // Not a fixed time: over Bluetooth the sound starts late.
  await page.waitForFunction(
    (first) => {
      const spoken = document.querySelector(".tx-spoken")?.textContent?.trim();
      return spoken && !first.includes(spoken);
    },
    items.slice(3, 6).map((cue) => cue.text),
  );
  expect((await played(page))[0].from).toBeCloseTo(items[3].start_ms / 1000, 2);

  // While it plays, the first arrow stops at the word being said.
  await forget(page);
  await press(page, "ArrowRight");
  const stretch = await heard(page);
  const text = await marked(page).innerText();
  const said = items.find(
    (cue) => Math.abs(cue.start_ms / 1000 - 0.05 - stretch.from) < 0.02,
  )!;
  expect(said.text).toBe(text);
  expect(said.start_ms).toBeGreaterThan(items[5].start_ms);

  await click(page, "Holz.");
  await expect(page.locator(".tx-marked, .tx-kept")).toHaveText("Holz.");
});

test("after a pause further on, the arrows start where it stopped", async ({
  page,
}) => {
  await open(page, WORKSHOP);
  await word(page, "Läuft").click();
  await page.waitForTimeout(1500);
  await press(page, " ");
  await expect(page.locator(".tx-marked, .tx-kept")).toHaveCount(0);
  const spoken = await said(page);
  await press(page, "ArrowRight");
  await expect(marked(page)).toHaveText(spoken);
});

test("Alt jumps five seconds, Shift a sentence", async ({ page }) => {
  await open(page, WORKSHOP);
  await goTo(page, 0);
  const at = () => page.getByRole("group", { name: /Stelle|Position/ });
  await press(page, "Alt+ArrowRight");
  await expect(at()).toContainText("0:09");
  await expect(marked(page)).toHaveCount(0);
  await press(page, "Shift+ArrowRight");
  await expect(at()).toContainText("0:11");
});

test("in subtitles the arrows move, Enter does nothing", async ({ page }) => {
  await open(page, WORKSHOP);
  await page.getByRole("radio", { name: "Untertitel" }).click();
  await press(page, "ArrowRight", 2);
  await expect(marked(page)).toHaveText("das");
  await press(page, "Enter");
  await expect(field(page)).toHaveCount(0);
});

test("smoothed text is moved through without what it leaves out", async ({
  page,
}) => {
  await open(page, WORKSHOP);
  await page.getByRole("radio", { name: "Geglättet" }).click();
  // "Ähm, am Klang." is shown as "Am Klang."
  await stopAt(page, "ist?");
  await press(page, "ArrowRight");
  await expect(marked(page)).toHaveText("Am");
  // The switch that was clicked has not kept the arrow keys.
  await expect(page.getByRole("radio", { name: "Geglättet" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
});

test("after a click on the timeline the arrows move by words", async ({
  page,
}) => {
  await open(page, WORKSHOP);
  const track = page.getByRole("slider");
  const box = (await track.boundingBox())!;
  await page.mouse.click(box.x + box.width - 26, box.y + box.height * 0.25);
  const spoken = await said(page);
  await press(page, "ArrowRight");
  await expect(marked(page)).toHaveText(spoken);
});

test("in a right-to-left passage the arrows are mirrored", async ({ page }) => {
  await open(page, WORKSHOP);
  await word(page, "Woher").click();
  await press(page, "Enter");
  await page.keyboard.type("لماذا");
  await press(page, "Enter");
  await expect(marked(page)).toHaveText("لماذا");
  await press(page, "ArrowLeft");
  await expect(marked(page)).toHaveText("kommt");
  await press(page, "ArrowRight");
  await expect(marked(page)).toHaveText("لماذا");

  // In the field, too, the left arrow goes to the end of such a word.
  await press(page, "Enter");
  await press(page, "ArrowLeft");
  await page.keyboard.type("؟");
  await expect(field(page)).toHaveText("لماذا؟");
});

test("while going through, the card has the keys", async ({ page }) => {
  await open(page, WORKSHOP);
  await page.getByRole("button", { name: /Durchgehen/ }).click();
  await expect(page.locator("[data-review]")).toBeVisible();
  await press(page, "ArrowLeft");
  await press(page, "ArrowRight");
  await expect(marked(page)).toHaveCount(0);
});

test("a double click still opens the sentence", async ({ page }) => {
  await open(page, WORKSHOP);
  await word(page, "Fichte,").dblclick();
  await expect(
    page.getByRole("textbox", { name: "Satz verbessern" }),
  ).toBeVisible();
  await expect(page.locator(".tx-marked, .tx-kept")).toHaveCount(0);
  await press(page, "Escape");
});

/** Replaces what the marked word says; "" removes it. */
const retype = async (page: Page, text: string) => {
  await press(page, "Enter");
  await expect(field(page)).toBeFocused();
  if (text) await page.keyboard.type(text);
  else await press(page, "Backspace");
  await press(page, "Enter");
  await expect(field(page)).toHaveCount(0);
};

test("the first and the last word can be changed and removed", async ({
  page,
}) => {
  await open(page, CALL);
  const all = async () =>
    (await cues(page, 6)).items.map((cue) => cue.text).join(" ");
  await goTo(page, 0);
  await retype(page, "Schönen");
  await expect.poll(all).toMatch(/^Schönen Tag, /);
  await retype(page, "");
  await expect(marked(page)).toHaveText("Tag,");
  await expect.poll(all).toMatch(/^Tag, /);

  await stopAt(page, "Dank.");
  await retype(page, "Gruß");
  await expect.poll(all).toMatch(/ Vielen Gruß\.$/);
  await retype(page, "");
  await expect(marked(page)).toHaveText("Vielen.");
  await expect.poll(all).toMatch(/ Vielen\.$/);
});

test("several typed words share the time of the one", async ({ page }) => {
  await open(page, WORKSHOP);
  await goTo(page, 2);
  const [before] = (await cues(page)).items.slice(2);
  await retype(page, "gute alte Gerät");
  await expect(marked(page)).toHaveText("gute");
  await expect.poll(() => textOf(page, 3, 2)).toBe("gute alte Gerät?");
  const after = (await cues(page)).items.slice(2, 5);
  expect(after[0].start_ms).toBe(before.start_ms);
  expect(after[2].end_ms).toBe(before.end_ms);
});

test("in a conversation and as Uni writes it", async ({ page }) => {
  await open(page, WORKSHOP);
  await page.getByRole("radio", { name: "Gespräch" }).click();
  await page.getByRole("radio", { name: "Uni" }).click();
  await click(page, "//Mhm//.");
  await press(page, "Enter");
  await expect(field(page)).toHaveText("Mhm");
  await page.keyboard.type("Aha");
  await press(page, "Enter");
  await expect(marked(page)).toHaveText("//Aha//.");

  await click(page, "@@ Meister");
  await press(page, "Enter");
  await expect(field(page)).toHaveText("Meister");
  await page.keyboard.type("Herr");
  await press(page, "Enter");
  await expect(marked(page)).toHaveText("@@ Herr");
});

test("without sound the arrows move and Enter edits, all in silence", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const src = Object.getOwnPropertyDescriptor(
      HTMLMediaElement.prototype,
      "src",
    )!;
    Object.defineProperty(HTMLMediaElement.prototype, "src", {
      ...src,
      // Nothing that can be played.
      set() {
        src.set!.call(this, "data:audio/wav,nothing");
      },
    });
  });
  await open(page, WORKSHOP);
  await expect(page.getByRole("status").first()).toBeVisible();
  await press(page, "ArrowRight", 3);
  await expect(marked(page)).toHaveText("Gerät?");
  await retype(page, "Band");
  await expect(marked(page)).toHaveText("Band?");
  await press(page, "ArrowRight");
  await expect(marked(page)).toHaveText("Gut,");
  expect(await played(page)).toHaveLength(0);
});

test("three hours of text answer a key at once", async ({ page }) => {
  await open(page, "Seminar Raumklang");
  // All of it has to be on the page.
  await expect
    .poll(() => page.locator("[data-c]").count())
    .toBeGreaterThan(15_000);
  await page.evaluate(() => {
    const times: number[] = [];
    let since = 0;
    window.addEventListener("keydown", () => (since = performance.now()), true);
    window.addEventListener("keydown", () => {
      // With the layout it brings, and the rendering of the playing state.
      document.body.getBoundingClientRect();
      requestAnimationFrame(() =>
        setTimeout(() => times.push(performance.now() - since)),
      );
    });
    Object.assign(window, { times });
  });
  const taken = () =>
    page.evaluate(() =>
      (window as unknown as { times: number[] }).times.splice(0),
    );
  for (let i = 0; i < 20; i += 1) {
    await press(page, "ArrowRight");
    await page.waitForTimeout(120);
  }
  const arrows = (await taken()).sort((a, b) => a - b);
  await press(page, "Enter");
  await expect(field(page)).toBeFocused();
  let enter: number | undefined;
  await expect.poll(async () => (enter ??= (await taken())[0])).toBeDefined();
  const [median, worst] = [arrows[10], arrows.at(-1)!].map(Math.round);
  console.log(
    `Key to next frame: arrows ${median} ms (worst ${worst}), Enter ${Math.round(enter!)} ms`,
  );
  // Rules with ":focus-within" once made Enter take a quarter of a second.
  expect(median).toBeLessThan(60);
  expect(worst).toBeLessThan(150);
  expect(enter).toBeLessThan(150);
});
