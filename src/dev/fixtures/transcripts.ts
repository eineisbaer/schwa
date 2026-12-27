import type {
  Cue,
  CueMark,
  Cues,
  Decisions,
  HistoryEntry,
  JobOptions,
  LinkImport,
  SearchHit,
  Suggestion,
  ToolStatus,
} from "@/bindings";
import { unmarked } from "@/reader/transcript";
import {
  DEMO_ASKED,
  DEMO_NOTES,
  DEMO_SECONDS,
  DEMO_TALK,
  demoEntries,
} from "../demo";
import type { Handlers } from "../preview";

const params = new URLSearchParams(location.search);
const demo = params.get("state") === "demo";
// The first start ends in an empty window, or with ?tapes in a full one.
const empty =
  params.get("state") === "empty" ||
  (params.get("state") === "onboarding" && !params.has("tapes"));
// ?voices=off: a conversation whose voices are not told apart yet.
const voices = params.get("voices") !== "off";
// Seconds at which the guest asks; everything else is the violin maker.
const ASKED = demo
  ? DEMO_ASKED
  : [4, 11, 22, 31, 698, 722, 729, 751, 778, 1210, 2870];

// [second it starts, sentence]. Made up, like every name in here.
const WORKSHOP: [number, string][] = [
  [4, "Läuft das Gerät? Gut, dann fangen wir an."],
  [
    11,
    "Wir sitzen hier in der Werkstatt, und auf der Bank liegt eine Decke, die schon halb gewölbt ist.",
  ],
  [
    22,
    "Beim letzten Mal in Mittenwald ging es um den Lack, heute geht es um das Holz.",
  ],
  [31, "Woher kommt die Fichte, aus der Sie bauen?"],
  [
    36,
    "Aus dem Schwarzwald und aus dem Fleimstal, je nachdem, was gerade zu haben ist.",
  ],
  [
    46,
    "Wichtig ist, dass der Baum langsam gewachsen ist, auf magerem Boden und nicht zu weit unten.",
  ],
  [57, "Ich ich fahre selbst hin und klopfe die Stämme ab."],
  [662, "Das Lager oben unter dem Dach kennen Sie ja noch."],
  [
    668,
    "Im Sommer wird es dort so warm, dass man es keine halbe Stunde aushält.",
  ],
  [698, "Wie lange liegt das Holz bei Ihnen, bevor Sie es anfassen?"],
  [704, "Fichte mindestens acht Jahre, Ahorn eher zehn."],
  [
    710,
    "Früher sagte @@ Meister Brugger ##, das Holz müsse so alt sein wie der Lehrling.",
  ],
  [716, "Daran halte ich mich _nicht_ mehr."],
  [722, "Und woran merken Sie, dass es so weit ist?"],
  [726, "Ähm, am Klang."],
  [729, "Mhm."],
  [
    731,
    "Man hält das Br- das Brett an einem Punkt, klopft, und wenn es nachsingt, ist es trocken.",
  ],
  [
    742,
    "Ein Messgerät habe ich auch, aber das bestätigt meistens nur, was ich schon gehört habe.",
  ],
  [751, "Hat sich das mit den wärmeren Sommern verändert?"],
  [756, "Das Trocknen geht schneller, und das ist nicht nur gut."],
  [
    762,
    "Zu schnell getrocknetes Holz reißt an den Enden, gern erst nach Monaten, wenn die Decke schon gearbeitet ist.",
  ],
  [778, "Was machen Sie dann?"],
  [781, "Von vorn anfangen."],
  [
    785,
    "Manchmal lässt sich ein Riss leimen, aber dann weiß ich, dass er da ist, und der Kunde aus Mittenwald soll es auch wissen.",
  ],
  [
    799,
    "Eine Geige hält zweihundert Jahre, da kommt es auf vier Wochen nicht an.",
  ],
  [
    1210,
    "In Mittenwald bauen Sie nur drei Instrumente im Jahr, haben Sie gesagt.",
  ],
  [1217, "Drei, wenn keine Reparaturen kommen."],
  [1222, "Es kommen aber immer Reparaturen."],
  [2870, "Dann danke ich Ihnen für den Nachmittag."],
  [2875, "Nehmen Sie den Kaffee ruhig mit."],
];

const CALL: [number, string][] = [
  [
    1,
    "Guten Tag, im Treppenhaus im zweiten Stock ist seit Montag das Licht aus.",
  ],
  [7, "Könnten Sie jemanden vorbeischicken? Vielen Dank."],
];

// Three hours, to see how the window copes.
const SEMINAR: [number, string][] = Array.from({ length: 1500 }, (_, index) => [
  4 + index * 7 + (index % 9 === 8 ? 3 : 0),
  WORKSHOP[index % WORKSHOP.length][1],
]);

const bare = (word: string) => word.replace(/[^\p{L}]/gu, "").toLowerCase();
const markOf = (word: string, next = ""): CueMark | null => {
  // "um" is an everyday word in German.
  if ((demo ? /^(um|uh)[,.]?$/i : /^(äh|ähm|hm)[,.]?$/i).test(word))
    return "filler";
  if (word.endsWith("-")) return "broken";
  return bare(word) !== "" && bare(word) === bare(next) ? "repeat" : null;
};

/** Written in by hand, each behind the sentence that starts at this second. */
const NOTES: [number, string][] = demo
  ? DEMO_NOTES
  : [
      [704, "lacht"],
      [731, "unverständlich"],
    ];

/** Spreads the words of each sentence over the time until the next one. */
const wordCues = (
  sentences: [number, string][],
  end: number,
  speakers: boolean,
): Cues => {
  const items: Cue[] = sentences.flatMap(([start, sentence], index) => {
    // The marks of a name stay with its first and last word.
    const words = sentence.split(/(?<!@@) (?!##)/);
    const next = sentences[index + 1]?.[0] ?? end;
    // Spoken at 2.6 words a second at most, so real pauses stay pauses.
    const step = Math.min(((next - start) * 1000 - 300) / words.length, 385);
    return words.map((text, word) => {
      const mark = markOf(text, words[word + 1]);
      return {
        start_ms: Math.round(start * 1000 + word * step),
        end_ms: Math.round(start * 1000 + (word + 0.9) * step),
        text,
        ...(speakers && { speaker: ASKED.includes(start) ? 0 : 1 }),
        ...(mark && { mark }),
      };
    });
  });
  const pauses = items.slice(1).flatMap((next, index) => {
    const start_ms = items[index].end_ms;
    return next.start_ms - start_ms >= 300
      ? [{ start_ms, end_ms: next.start_ms }]
      : [];
  });
  const notes = NOTES.flatMap(([second, text]) => {
    const at = sentences.findIndex(([start]) => start === second);
    const next = sentences[at + 1]?.[0];
    const last = items
      .filter(({ start_ms }) => next && start_ms < next * 1000)
      .pop();
    return at >= 0 && last ? [{ at_ms: last.end_ms, text }] : [];
  });
  return { kind: "word", items, pauses, notes };
};

const now = Math.floor(Date.now() / 1000);
const entry = (
  id: number,
  hoursAgo: number,
  seconds: number,
  text: string,
  more: Partial<HistoryEntry> = {},
): HistoryEntry => ({
  id,
  file_name: `recording-${id}-${seconds}s.wav`,
  timestamp: now - hoursAgo * 3600,
  saved: false,
  title: `Aufnahme ${id}`,
  transcription_text: text,
  post_processed_text: null,
  post_process_prompt: null,
  post_process_requested: false,
  source_name: null,
  language: "de",
  language_source: null,
  has_cues: false,
  duration_ms: seconds * 1000,
  source_url: null,
  saved_path: null,
  speaker_names: [],
  name: null,
  model: null,
  revision: 0,
  has_previous: false,
  document_head: null,
  original_name: null,
  ...more,
});

/** The sound kept as it came, as files and links have it. */
const original = (id: number, seconds: number, extension: string) =>
  `recording-${id}-${seconds}s.original.${extension}`;

const textFrom = (sentences: [number, string][]) =>
  unmarked(sentences.map(([, sentence]) => sentence).join(" "));
const link = (name: string, path: string, saved: string | null) => ({
  source_name: name,
  source_url: `https://video.example/${path}`,
  saved_path: saved && `/Users/beispiel/Desktop/Transcripts/${saved}`,
});

const entries: HistoryEntry[] = empty
  ? []
  : demo
    ? demoEntries(entry, textFrom(DEMO_TALK))
    : [
        entry(8, 0.1, 5050, "", {
          ...link("Vorlesung 7: Gedächtnis und Vergessen", "v7", null),
          original_name: original(8, 5050, "webm"),
        }),
        entry(7, 3, 2912, textFrom(WORKSHOP), {
          original_name: original(7, 2912, "m4a"),
          model: "parakeet-ultra",
          source_name: "Werkstattgespräch Geigenbau, Teil 2.m4a",
          has_cues: true,
          speaker_names: voices ? ["", "Frau Albers"] : [],
          saved_path: "/Users/beispiel/Desktop/Transcripts/werkstatt-2.txt",
        }),
        // Dictated here, so it is known when.
        entry(6, 5, 42, textFrom(CALL), { has_cues: true }),
        entry(5, 26, 1865, "", { source_name: "alte-kassette-03.wma" }),
        entry(
          4,
          28,
          3527,
          "Willkommen zur vierten Folge. Heute geht es um den Nachhall und darum, warum eine leere Kirche anders klingt als eine volle.",
          link("Ringvorlesung Akustik, Folge 4", "akustik-4", "akustik-04.txt"),
        ),
        entry(3, 50, 10800, textFrom(SEMINAR), {
          ...link("Seminar Raumklang", "raumklang", null),
          // The window cannot play this one, so the recording is heard.
          original_name: original(3, 10800, "mka"),
          has_cues: true,
          model: "cohere-transcribe-2.0-nano",
        }),
        entry(
          2,
          75,
          75,
          "Kartons aus dem Keller holen, den Strom ummelden und den Schlüssel bei Nachbars abgeben.",
        ),
        entry(
          1,
          99,
          1328,
          "Heute stellen wir die Bremsen ein. Ihr braucht einen Inbusschlüssel und etwas Geduld.",
          link("Bremsen am Fahrrad einstellen", "bremsen", "bremsen.txt"),
        ),
      ];

let imports: LinkImport[] =
  empty || demo
    ? []
    : [
        {
          id: 91,
          url: "https://video.example/harz",
          title: "Harz kochen, ein Versuch",
          duration_secs: 914,
          status: { state: "downloading", percent: 38 },
        },
      ];

const emit = (event: string, payload: unknown) =>
  void import("@tauri-apps/api/event").then((api) => api.emit(event, payload));
const importsChanged = () => emit("link-imports-changed", { imports });

const find = (id: unknown) => entries.find((item) => item.id === id);
const updateEntry = (id: unknown, change: Partial<HistoryEntry>) => {
  Object.assign(find(id)!, change);
  emit("history-update-payload", { action: "updated", entry: { ...find(id) } });
};

/** What was edited or written again while the page is open. */
const stored = new Map<number, Cues>();
const former = new Map<number, Cues>();
const cuesOf = (id: unknown): Cues | null => {
  const item = find(id);
  if (!item?.has_cues) return null;
  return (
    stored.get(item.id) ??
    (item.id === 3
      ? wordCues(SEMINAR, 10800, false)
      : item.id === 6
        ? wordCues(CALL, 42, false)
        : demo
          ? wordCues(DEMO_TALK, DEMO_SECONDS, true)
          : wordCues(WORKSHOP, 2912, item.speaker_names.length > 0))
  );
};
const textOf = (cues: Cues) =>
  unmarked(cues.items.map((cue) => cue.text).join(" "));

/** Pretends to transcribe for three seconds. */
const runJob = (id: number, options: JobOptions) => {
  const report = (status: unknown) =>
    emit("transcription-job", { entry_id: id, status });
  report({ state: "queued" });
  let percent = 0;
  const timer = setInterval(() => {
    percent += 10;
    if (percent < 100) {
      report({ state: "running", percent });
      return;
    }
    clearInterval(timer);
    const before = cuesOf(id);
    if (before) former.set(id, before);
    const cues = wordCues(WORKSHOP, 2912, options.speakers);
    stored.set(id, cues);
    updateEntry(id, {
      has_cues: true,
      has_previous: before !== null,
      model: options.model ?? "parakeet-ultra",
      revision: find(id)!.revision + 1,
      speaker_names: options.speakers ? ["", ""] : [],
      transcription_text: textOf(cues),
    });
    report({ state: "finished" });
  }, 300);
};

/** What the app would ask about in the workshop talk. */
const suggestionsFor = (cues: Cues): Suggestion[] => {
  const words = (kind: "name" | "drawn", word: string): Suggestion[] =>
    cues.items
      .filter((cue) => bare(cue.text) === word.toLowerCase())
      .map(({ start_ms, end_ms }) => ({
        kind,
        start_ms,
        end_ms,
        text: word,
      }));
  const heard = (
    kind: "sound" | "unclear",
    second: number,
    seconds: number,
    text: string,
  ): Suggestion => ({
    kind,
    start_ms: second * 1000,
    end_ms: (second + seconds) * 1000,
    text,
  });
  if (demo)
    return [
      ...words("name", "Harlow").slice(0, 6),
      ...words("drawn", "wider").slice(0, 3),
    ];
  return [
    ...words("name", "Mittenwald"),
    ...words("name", "Schwarzwald"),
    ...words("name", "Fleimstal"),
    heard("sound", 61, 1.5, "laughter"),
    ...words("drawn", "warm"),
    heard("unclear", 694, 1.4, ""),
    heard("sound", 746.5, 1.5, "door_bell"),
    heard("sound", 804, 1.5, "cough"),
  ];
};

/** Rejected places and where going through stopped, by entry. */
const decided = new Map<number, Decisions>();

const search = (query: string): SearchHit[] => {
  const wanted = query.trim().toLowerCase();
  if (!wanted) return [];
  return entries.flatMap((item) => {
    const text = item.transcription_text;
    const at = text.toLowerCase().indexOf(wanted);
    const name = (item.name ?? item.source_name ?? "").toLowerCase();
    if (at < 0) {
      const only = { at_ms: null, before: "", hit: "", after: "", count: 0 };
      return name.includes(wanted) ? [{ id: item.id, ...only }] : [];
    }
    const word = text.slice(0, at).split(" ").length - 1;
    const end = at + wanted.length;
    return [
      {
        id: item.id,
        at_ms: cuesOf(item.id)?.items[word]?.start_ms ?? null,
        before: text.slice(Math.max(0, at - 32), at),
        hit: text.slice(at, end),
        after: text.slice(end, end + 48),
        count: text.toLowerCase().split(wanted).length - 1,
      },
    ];
  });
};

const saveRevision = (
  id: unknown,
  revision: unknown,
  change: Partial<HistoryEntry>,
) => {
  const next = find(id)!.revision + 1;
  if (revision !== next - 1) throw "changed";
  updateEntry(id, { ...change, revision: next });
  return next;
};

// The lecture is being transcribed while the page is open.
if (!empty) {
  let percent = 62;
  const tick = () =>
    emit("transcription-job", {
      entry_id: 8,
      status: { state: "running", percent },
    });
  setTimeout(() => {
    tick();
    if (!demo)
      emit("transcription-job", {
        entry_id: 5,
        status: { state: "failed", error: "ffmpeg-missing" },
      });
  }, 600);
  if (!params.has("still")) {
    setInterval(() => {
      percent = Math.min(99, percent + 1);
      tick();
    }, 4000);
  }
}

export const handlers: Handlers = {
  get_history_entries: ({ cursor }) => ({
    entries: cursor == null ? entries : [],
    has_more: false,
  }),
  get_history_cues: ({ id }) => cuesOf(id),
  get_previous_cues: ({ id }) => former.get(id as number) ?? null,
  restore_previous_text: ({ id }) => {
    const now = cuesOf(id);
    const then = former.get(id as number);
    if (!now || !then) throw "no-previous-text";
    stored.set(id as number, then);
    former.set(id as number, now);
    saveRevision(id, find(id)!.revision, { transcription_text: textOf(then) });
    return null;
  },
  save_history_cues: ({ id, revision, cues, speakerNames }) => {
    const next = saveRevision(id, revision, {
      speaker_names: speakerNames as string[],
      transcription_text: textOf(cues as Cues),
    });
    stored.set(id as number, cues as Cues);
    return next;
  },
  save_history_text: ({ id, revision, text }) =>
    saveRevision(id, revision, { transcription_text: String(text) }),
  rename_history_entry: ({ id, name }) => {
    updateEntry(id, { name: String(name).trim() || null });
    return null;
  },
  save_document_head: ({ id, head }) => {
    updateEntry(id, { document_head: head as HistoryEntry["document_head"] });
    return null;
  },
  start_entry_recording: () => null,
  stop_entry_recording: () => 42_000,
  discard_entry_recording: () => null,
  transcribe_entry_recording: ({ options }) => {
    const added = entry(100 + entries.length, 0, 42, "");
    entries.unshift(added);
    emit("history-update-payload", { action: "added", entry: added });
    runJob(added.id, options as JobOptions);
    return added;
  },
  measure_pauses: ({ id }) => cuesOf(id)?.pauses ?? [],
  get_review: ({ id }) => {
    const cues = cuesOf(id);
    return {
      found: id === 7 && cues ? suggestionsFor(cues) : [],
      ...(decided.get(id as number) ?? { rejected: [], at: null }),
    };
  },
  save_review_decisions: ({ id, decisions }) => {
    decided.set(id as number, decisions as Decisions);
    return null;
  },
  search_transcripts: ({ query }) => search(String(query)),
  separate_speakers: async ({ id }) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    if (params.get("model") === "missing") throw "speaker-model-missing";
    updateEntry(id, {
      speaker_names: ["", ""],
      revision: find(id)!.revision + 1,
    });
    return null;
  },
  rename_speaker: ({ id, speaker, name }) => {
    updateEntry(id, {
      speaker_names: find(id)!.speaker_names.map((old, index) =>
        index === speaker ? String(name).trim() : old,
      ),
    });
    return null;
  },
  "plugin:log|log": () => null,
  export_history_audio: ({ id }) => {
    const item = find(id)!;
    const extension = (item.original_name ?? item.file_name).split(".").pop();
    const name =
      item.name ?? item.source_name?.replace(/\.(m4a|wma)$/, "") ?? item.title;
    return `/Users/beispiel/Desktop/Transcripts/${name}.${extension}`;
  },
  "plugin:opener|reveal_item_in_dir": () => null,
  toggle_history_entry_saved: () => null,
  delete_history_entry: () => null,
  delete_history_audio: () => null,
  get_recordings_size: () => 1_730_000_000,
  retry_history_entry_transcription: ({ id, options }) => {
    runJob(id as number, options as JobOptions);
    return null;
  },
  cancel_history_entry_transcription: ({ id }) => {
    emit("transcription-job", { entry_id: id, status: { state: "finished" } });
    return null;
  },
  export_history_entry: ({ id, formats }) =>
    (formats as string[]).map((format) => {
      const path = `/Users/beispiel/Desktop/Transcripts/${find(id)?.title}.${format}`;
      emit("history-update-payload", {
        action: "updated",
        entry: { ...find(id), saved_path: path },
      });
      return path;
    }),
  reveal_saved_transcript: () => null,
  open_recordings_folder: () => null,
  check_link: async ({ url }) => {
    await new Promise((resolve) => setTimeout(resolve, 900));
    const address = String(url);
    if (!address.startsWith("http")) throw "invalid-link";
    if (address.includes("fehlt")) throw "yt-dlp-missing";
    if (address.includes("403")) throw "link-refused";
    const count = address.includes("liste") ? 31 : 1;
    return {
      items: Array.from({ length: count }, (_, index) => ({
        url: `${address}#${index + 1}`,
        title: count > 1 ? `Reihe, Teil ${index + 1}` : "Leim aus Knochen",
        duration_secs: 600 + index * 30,
      })),
      confirm: count >= 25,
    };
  },
  import_links: ({ items }) => {
    const added = items as LinkImport[];
    imports = [
      ...imports,
      ...added.map((item, index) => ({
        ...item,
        id: 100 + imports.length + index,
        status: { state: "waiting" as const },
      })),
    ];
    importsChanged();
    return null;
  },
  get_link_imports: () => imports,
  cancel_link_import: ({ id }) => {
    imports = imports.filter((item) => item.id !== id);
    importsChanged();
    return null;
  },
  retry_link_import: () => null,
  transcribe_file: async ({ path, options }) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const name = String(path).split("/").pop()!;
    if (name.endsWith(".wma")) throw "ffmpeg-missing";
    const added = entry(100 + entries.length, 0, 2912, "", {
      source_name: name,
    });
    entries.unshift(added);
    emit("history-update-payload", { action: "added", entry: added });
    runJob(added.id, options as JobOptions);
    return added;
  },
  get_tool_status: (): ToolStatus => ({
    yt_dlp: params.get("tool") === "missing" ? null : "2026.12.12",
    ffmpeg: false,
  }),
};
