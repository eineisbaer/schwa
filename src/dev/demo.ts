// ?state=demo: an English conversation for the picture in the readme. Made up,
// like every name in here.
import type { HistoryEntry } from "@/bindings";

/** Who speaks (0 asks), the sentence, and the silence after it in seconds. */
const LINES: [0 | 1, string, number][] = [
  [0, "So, um, how did you get into driving the night bus?", 1.2],
  [1, "By accident, really.", 0.4],
  [1, "My brother drove the 14, and one winter he he broke his wrist.", 0.9],
  [1, "Somebody had to take over, so I said I would do it for two weeks.", 0.3],
  [0, "And when was that?", 2.6],
  [1, "Uh, nineteen years ago.", 0.8],
  [0, "Mhm.", 0.4],
  [1, "You learn to hear the street, you know?", 0.5],
  [1, "Wet asphalt sounds, um, sounds wider than dry asphalt.", 1.4],
  [0, "What is the quietest hour?", 0.6],
  [1, "Between three and four.", 1.7],
  [1, "After that the bak- the bakers get on, and it smells of bread.", 0.7],
  [0, "Do people talk to you at that hour?", 0.5],
  [1, "More than during the day.", 0.4],
  [
    1,
    "At night nobody is in a hurry, except the ones who missed the last train to @@ Harlow ##.",
    2.2,
  ],
  [0, "And what do they talk about?", 0.8],
  [1, "Mostly about where they should have been.", 1.1],
];

export const DEMO_SECONDS = 1874;
export const DEMO_TALK: [number, string][] = [];
/** The seconds at which the one who asks begins. */
export const DEMO_ASKED: number[] = [];

// The conversation goes round until the recording is over.
let at = 2.4;
for (let index = 0; ; index++) {
  const [who, sentence, silence] = LINES[index % LINES.length];
  const spoken = sentence.split(" ").length * 0.36 + 0.3;
  if (at + spoken > DEMO_SECONDS - 4) break;
  const start = Math.round(at * 100) / 100;
  DEMO_TALK.push([start, sentence]);
  if (who === 0) DEMO_ASKED.push(start);
  at += spoken + silence;
}
export const DEMO_NOTES: [number, string][] = [[DEMO_TALK[5][0], "laughs"]];

type Entry = (
  id: number,
  hoursAgo: number,
  seconds: number,
  text: string,
  more?: Partial<HistoryEntry>,
) => HistoryEntry;

export const demoEntries = (entry: Entry, talk: string): HistoryEntry[] => [
  entry(8, 0.1, 5050, "", {
    source_name: "Lecture 7: Memory and forgetting",
    source_url: "https://video.example/lecture-7",
  }),
  entry(7, 2, DEMO_SECONDS, talk, {
    source_name: "Ruth, night bus.m4a",
    original_name: "recording-7-1874s.original.m4a",
    model: "cohere-transcribe-2.0-nano",
    language: "en",
    has_cues: true,
    speaker_names: ["Interviewer", "Ruth"],
    saved_path: "/Users/example/Documents/Transcripts/ruth-night-bus.txt",
  }),
  entry(
    6,
    4,
    38,
    "Ask the landlord about the bicycle shed, and return the drill.",
  ),
  entry(4, 27, 3527, "Welcome back. Today we clap in an empty church.", {
    source_name: "Room acoustics, seminar 4",
    source_url: "https://video.example/acoustics-4",
  }),
  entry(3, 30, 2210, "The first bakery opened next to the ferry.", {
    source_name: "Walter, bakery.m4a",
  }),
  entry(
    2,
    74,
    61,
    "Three chapters left, and the footnotes for the second one.",
  ),
  entry(1, 98, 1328, "Today we adjust the brakes.", {
    source_name: "Adjusting bicycle brakes",
    source_url: "https://video.example/brakes",
  }),
];
