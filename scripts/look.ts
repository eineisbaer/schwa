// Looks at the app in a browser with made-up data, without starting the app:
//   bun scripts/look.ts <name> '<steps as JSON>'
// Every run starts afresh. Steps run in order, for example:
//   [{"open":"?state=ready&lang=de"},{"click":"text=Modell"},{"wait":300},{"shot":"menu"}]
// open (what follows preview.html, or another page: "/other.html"), dark (true|false), size ([w,h]),
// click / dblclick / hover (Playwright selector), clickAt / hoverAt ([x,y]),
// drag ([x1,y1,x2,y2]), type, press ("Enter", "Meta+f"), paste (text),
// scroll ([x,y,dy]), wait (ms), read (selector, prints its texts),
// eval (expression, prints its value), shot (name, saved as .look/<name>-<shot>.png)
import { mkdirSync } from "node:fs";
import { webkit } from "@playwright/test";
import { createServer } from "vite";

type Step = Record<string, never>;
const [name = "look", steps = '[{"shot":"start"}]'] = process.argv.slice(2);

const server = await createServer({
  logLevel: "error",
  server: {
    port: 15000 + Math.floor(Math.random() * 20000),
    strictPort: false,
    hmr: false,
  },
});
await server.listen();
const base = `${server.resolvedUrls!.local[0]}preview.html`;
const browser = await webkit.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
const problems = new Set<string>();
page.on("pageerror", (error) => problems.add(error.message.slice(0, 300)));
page.on("console", (message) => {
  if (message.type() === "error") problems.add(message.text().slice(0, 300));
});
// Nothing here may ever be heard.
await page.addInitScript(() => {
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    this.muted = true;
    return play.call(this);
  };
});
const open = async (query: string) => {
  await page.goto(
    query.startsWith("/") ? new URL(query, base).href : base + query,
  );
  // The first start compiles everything, which takes a while.
  await page
    .waitForFunction(
      () => document.querySelector("#root")?.childElementCount,
      null,
      { timeout: 60_000 },
    )
    .catch(() => problems.add("The page stayed empty."));
  await page.waitForTimeout(700);
};

const patience = { timeout: 3000 };
const run: Record<string, (value: never) => Promise<unknown>> = {
  open,
  dark: (on: boolean) =>
    page.emulateMedia({ colorScheme: on ? "dark" : "light" }),
  size: ([width, height]: number[]) => page.setViewportSize({ width, height }),
  click: (target: string) => page.click(target, patience),
  dblclick: (target: string) => page.dblclick(target, patience),
  hover: (target: string) => page.hover(target, patience),
  clickAt: ([x, y]: number[]) => page.mouse.click(x, y),
  hoverAt: ([x, y]: number[]) => page.mouse.move(x, y),
  drag: async ([x1, y1, x2, y2]: number[]) => {
    await page.mouse.move(x1, y1);
    await page.mouse.down();
    await page.mouse.move(x2, y2, { steps: 12 });
    await page.mouse.up();
  },
  type: (text: string) => page.keyboard.type(text),
  press: (key: string) => page.keyboard.press(key),
  paste: (text: string) =>
    page.evaluate((pasted) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text", pasted);
      (document.activeElement ?? document.body).dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData,
          bubbles: true,
          cancelable: true,
        }),
      );
    }, text),
  scroll: async ([x, y, dy]: number[]) => {
    await page.mouse.move(x, y);
    await page.mouse.wheel(0, dy);
  },
  wait: (ms: number) => page.waitForTimeout(ms),
  read: async (target: string) =>
    console.log(target, "=>", await page.locator(target).allInnerTexts()),
  eval: async (expression: string) =>
    console.log(expression, "=>", await page.evaluate(expression)),
  shot: async (shot: string) => {
    mkdirSync(".look", { recursive: true });
    await page.waitForTimeout(150);
    const path = `.look/${name}-${shot}.png`;
    await page.screenshot({ path });
    console.log("Picture:", path);
  },
};

const list = JSON.parse(steps) as Step[];
if (!list[0] || !("open" in list[0])) await open("?state=ready&lang=de");
for (const step of list) {
  for (const [action, value] of Object.entries(step)) {
    try {
      await run[action](value);
    } catch (error) {
      console.log("FAILED", action, value, String(error).split("\n")[0]);
    }
  }
}
if (problems.size > 0) console.log("PROBLEMS ON THE PAGE:", [...problems]);
await browser.close();
await server.close();
process.exit(0);
