<p align="center">
  <img src="docs/images/icon.png" width="128" alt="">
</p>

<h1 align="center">Schwa</h1>

<p align="center">Turns recordings into text on your Mac, and keeps the ums, the pauses and the repetitions.</p>

<p align="center">
  <a href="https://github.com/eineisbaer/schwa/releases/latest">Download for Mac</a> ·
  <a href="#first-transcript">First transcript</a> ·
  <a href="#what-leaves-your-mac">Privacy</a>
</p>

![The Schwa window: recordings on the left, a transcript with two speakers in the middle, a timeline on the right](docs/images/window.png)

Most transcription apps tidy up what people say. For interviews, that is often the part you need. Schwa writes down what was said and marks the hesitations, so you can show them or hide them later.

The name is the letter ə, called schwa. It is the plain vowel in the middle of the mouth, close to the sound people make while they think.

## What it does

- **Files, links and the microphone.** Drop in audio or video, paste a link to YouTube or another site, or record.
- **Speakers.** Tells voices apart and gives each one a color. You can rename them.
- **Pauses, ums, repetitions.** Pauses are measured in the sound itself, whichever model you use.
- **Word by word.** Every word plays on its own. Move with the arrow keys, press Enter, type the correction.
- **Suggestions.** Finds likely names, laughter, unclear and drawn-out passages, plays each one and lets you decide.
- **Export.** A document for Word and Pages with time marks, plain text, SRT and VTT subtitles, JSON, or the original sound.
- **Dictation.** Press Option+Space in any app and speak. This part comes from [Handy](https://github.com/cjpais/Handy).

## Install

You need a Mac with an Apple chip (M1 or later). Schwa has only been tested on macOS 27.

1. Download `Schwa.zip` from the [latest release](https://github.com/eineisbaer/schwa/releases/latest) and open it.
2. Drag **Schwa** into your Applications folder and open it. macOS will say that it cannot check the app.
3. Open **System Settings → Privacy & Security**, scroll down and click **Open Anyway**.

macOS asks because Schwa is not registered with Apple, which costs 99 dollars a year. If you would rather not trust a download, [build it yourself](BUILD.md).

### Allow dictation

Only needed to dictate into other apps. Files, links and recordings in Schwa work without it, so you can click **Later** during setup. Where to allow it depends on your macOS, always under **System Settings → Privacy & Security**:

- **macOS 27.3 and later:** Schwa opens **System & App Protection Override** and shows the steps. Click **+**, choose **Schwa**, then **Override System Protections**, not “Choose Apps”. Confirm each point and enter your password.
- **macOS 27.0 to 27.2:** turn on Schwa under **Device Control and Data Access**.
- **Before macOS 27:** turn on Schwa under **Accessibility**.

The warnings are strong because this permission lets an app control the whole Mac. Schwa uses it for your shortcut and to paste the text.

Schwa does not update itself. After you install a newer version, dictation may stop typing although System Settings still shows it as allowed. Remove Schwa from the same list and add it again.

## First transcript

1. Drop a recording into the window or paste a link.
2. Pick a model and say whether to tell speakers apart. Schwa downloads what is missing, once.
3. Read, listen and correct. Everything is saved as you go.

On a MacBook Pro with M1 Pro, a recording of 3 hours and 22 minutes took about 3 minutes with Cohere Transcribe 2 Nano. Telling speakers apart takes longer.

### Which model

Tested on three artificial German recordings with 645 words. Real interviews will have more errors.

| Model                    | Wrong words | Keeps “äh” and “ähm” |
| ------------------------ | ----------- | -------------------- |
| Cohere Transcribe 2      | 0.9 %       | yes                  |
| Cohere Transcribe 2 Nano | 1.4 %       | yes                  |
| Parakeet Ultra           | 3.3 %       | no                   |
| Nemotron                 | 10.5 %      | no                   |

Start with Cohere Transcribe 2 Nano, a download of about 500 MB.

## Writing styles

You can switch at any time. Nothing gets lost.

| Style        | What it shows                                                                                                        |
| ------------ | -------------------------------------------------------------------------------------------------------------------- |
| **Verbatim** | Ums, repetitions and broken-off words. Pauses as `(.)`, `(..)`, `(...)`                                              |
| **Smoothed** | The same text without them, easy to read                                                                             |
| **Uni**      | After Kallmeyer and Schütze: a dash per second of pause, `//mhm//`, speakers as `I` and `B`, marked names in `@@ ##` |

Verbatim and Smoothed are based on the rules by Dresing and Pehl. In Uni, the document has numbered lines and a head with date, place and person.

**Before you pass a transcript on:** only Uni replaces the names of speakers, with `I` and `B`. Verbatim and Smoothed write the names you gave them, in every format. Names that are spoken in the text always stay readable. Uni puts `@@ Name ##` around those you marked or confirmed, so that you can find and replace them.

## Keys

| Key          | Does                                         |
| ------------ | -------------------------------------------- |
| ← →          | go to the next word and play it              |
| Enter        | correct the marked word, Enter again to save |
| Shift + ← →  | go sentence by sentence                      |
| Option + ← → | jump five seconds                            |
| Space        | play and pause                               |
| Cmd + F      | search                                       |
| Cmd + Z      | undo                                         |

## What leaves your Mac

Transcribing, telling speakers apart and finding suggestions all happen on your Mac. Schwa collects no statistics. It goes online for these things only:

- downloading models, from Hugging Face and from Handy's server
- loading links, with [yt-dlp](https://github.com/yt-dlp/yt-dlp), which it downloads and updates from GitHub
- cleaning up dictated text with an AI service, if you turn that on and enter a key. It is off by default. Leave it off for confidential recordings.

Recordings and texts are kept in two places:

- `~/Library/Application Support/com.eineisbaer.transcriber2` has everything the app needs.
- `Transcripts` on your desktop gets a copy of every finished text. If iCloud syncs your desktop, these copies go to Apple. You can pick another folder or turn this off in the settings.

Schwa does not encrypt any of this. Turn on FileVault if you work with confidential interviews.

## When something does not work

**The dictation shortcut does nothing.** macOS blocks shortcuts of other apps while a password is being typed, and some apps leave that protection on. Leave the password field, or quit the app that Schwa names. In Terminal, turn off **Secure Keyboard Entry** in the Terminal menu.

**Names and sounds are missing in the suggestions.** Some will be, and some will be wrong. They save you searching, they do not replace listening.

**Dialect comes out as standard language.** Most models do that. It has to be typed by hand.

The window is in German and English. Other languages are partly translated.

Anything else? [Open an issue](https://github.com/eineisbaer/schwa/issues). Leave out names and recordings, since everyone can read it.

## Built on Handy

Schwa is a fork of [Handy](https://github.com/cjpais/Handy) by CJ Pais. Dictation, the handling of models and much of the foundation come from there. Schwa is not affiliated with Handy or endorsed by it. Please report problems with Schwa here, not there.

Speech recognition runs on [ggml](https://github.com/ggml-org/ggml), the app on [Tauri](https://tauri.app). The models have licenses of their own.

[MIT license](LICENSE)
