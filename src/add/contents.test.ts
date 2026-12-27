import assert from "node:assert/strict";
import { contents } from "./contents";
import { looksLikeLink, splitLinks } from "./linkErrors";

const link = (title: string, duration_secs: number | null) => ({
  url: `https://video.example/${title}`,
  title,
  duration_secs,
});

{
  const { names, more, lengthMs } = contents(
    {
      files: ["/a/b/Gespräch 1.m4a", "C:\\x\\zwei.mp3"],
      links: [link("Folge", 60), link("Vier", 60), link("Fünf", 60)],
      recording: null,
    },
    "Neue Aufnahme",
  );
  assert.deepEqual(names, ["Gespräch 1.m4a", "zwei.mp3", "Folge"]);
  assert.equal(more, 2);
  assert.equal(lengthMs, null, "how long a file is, nobody has said");
}

assert.deepEqual(
  contents({ files: [], links: [], recording: 42_000 }, "Neue Aufnahme"),
  { names: ["Neue Aufnahme"], more: 0, lengthMs: 42_000 },
);
assert.equal(
  contents(
    { files: [], links: [link("a", 60), link("b", 30)], recording: 1000 },
    "R",
  ).lengthMs,
  91_000,
);
assert.equal(
  contents({ files: [], links: [link("a", null)], recording: null }, "R")
    .lengthMs,
  null,
);
assert.equal(
  contents({ files: [], links: [link("", null)], recording: null }, "R")
    .names[0],
  "https://video.example/",
  "without a title, the address",
);

assert(looksLikeLink("https://youtu.be/abc"));
assert(looksLikeLink("youtube.com/watch?v=1"));
assert(!looksLikeLink("Protokoll.docx"));
assert.deepEqual(splitLinks(" https://a.de/1  www.b.de "), [
  "https://a.de/1",
  "www.b.de",
]);
assert.deepEqual(splitLinks("Hallo du"), ["Hallo du"]);
assert.deepEqual(splitLinks("  "), []);

console.log("contents: ok");
