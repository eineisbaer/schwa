import { listen } from "@tauri-apps/api/event";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import "./RecordingOverlay.css";
import { commands, events } from "@/bindings";
import type {
  Notice,
  StreamPhase,
  StreamPhaseEvent,
  StreamTextEvent,
  StreamWorkKind,
} from "@/bindings";
import { LoaderCircle, Mic, X } from "lucide-react";
import { NoticeBadgeIcon } from "@/components/icons/NoticeBadgeIcon";
import i18n, { syncLanguageFromSettings } from "@/i18n";
import { noticeDisplay } from "@/lib/notices";
import type { ModelStateEvent } from "@/lib/types/events";
import { getLanguageDirection } from "@/lib/utils/rtl";
import { IconButton } from "@/ui/Button";
import { LevelMeter } from "./LevelMeter";

type OverlayState =
  | "recording"
  | "streaming"
  | "transcribing"
  | "processing"
  | "notice"
  | "live_notice";

const isNoticeState = (state: OverlayState) =>
  state === "notice" || state === "live_notice";

// Only call out a model load in the Live preview once it has run this long.
// Warm loads finish in well under this (~0.2s on Apple Silicon, ~1.5s on a
// Windows CPU backend), so the common case never flashes a loading notice while
// the user is speaking; cold loads can take 40s+.
const SLOW_MODEL_LOAD_MS = 2000;

// Matches the delay in `hide_recording_overlay`, so a notice can fade out.
const OVERLAY_FADE_MS = 300;

/** What is going on, between its icon and the way out. */
const Row: React.FC<{
  icon: React.ReactNode;
  children: React.ReactNode;
}> = ({ icon, children }) => {
  const { t } = useTranslation();
  return (
    <div className="grid h-9 shrink-0 grid-cols-[2rem_1fr_2rem] items-center px-1.5">
      <div className="flex justify-center">{icon}</div>
      <div className="flex justify-center px-1.5 whitespace-nowrap">
        {children}
      </div>
      <IconButton
        icon={X}
        label={t("tray.cancel")}
        onClick={() => void commands.cancelOperation()}
        className="size-8! rounded-full!"
      />
    </div>
  );
};

const RecordingOverlay: React.FC = () => {
  const { t } = useTranslation();
  const [isVisible, setIsVisible] = useState(false);
  const [state, setState] = useState<OverlayState>("recording");
  // `Stream::play()` returning does not mean hardware callbacks are flowing.
  // Stay visually in an arming state until the backend processes the first
  // actual microphone sample chunk.
  const [captureReady, setCaptureReady] = useState(false);
  // Recording starts while the model loads in the background. Say so, otherwise
  // a cold start looks like an empty Live preview that ignores speech, then a
  // hung "Writing …". Once recording stops, any in-flight load is the wait, so
  // the working label reflects it immediately; the Live note waits for the load
  // to be slow so fast loads don't flash it mid-speech.
  const [modelLoading, setModelLoading] = useState(false);
  const [modelLoadSlow, setModelLoadSlow] = useState(false);
  const modelLoadTimerRef = useRef<ReturnType<typeof setTimeout>>();
  // Latched per Live session: once the loading note has opened the panel, keep
  // it open after the load so it doesn't collapse and reopen when text arrives.
  const [loadNoticeShown, setLoadNoticeShown] = useState(false);
  const [streamText, setStreamText] = useState<StreamTextEvent>({
    committed: "",
    tentative: "",
  });
  const [phase, setPhase] = useState<StreamPhase>("listening");
  const [workKind, setWorkKind] = useState<StreamWorkKind>("transcribing");
  // Bumped on each new streaming session so the Live card remounts fresh.
  const [session, setSession] = useState(0);
  // Overlay placement (top vs bottom of the screen). The Live panel grows downward
  // from a top overlay and upward from a bottom one.
  const [position, setPosition] = useState<"top" | "bottom">("bottom");
  const [notice, setNotice] = useState<Notice | null>(null);
  const fadeTimerRef = useRef<ReturnType<typeof setTimeout>>();
  // Live-text scroll-back: the text region "sticks" to the newest line while the
  // user is at the bottom; if they scroll up to read history, auto-follow pauses
  // until they scroll back down.
  const capRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);
  const direction = getLanguageDirection(i18n.language);

  useEffect(() => {
    const listeners = [
      listen<Notice>("overlay-notice", (event) => {
        clearTimeout(fadeTimerRef.current);
        setNotice(event.payload);
      }),

      listen("show-overlay", async (event) => {
        const overlayState = event.payload as OverlayState;
        clearTimeout(fadeTimerRef.current);
        if (!isNoticeState(overlayState)) setNotice(null);
        // Reset synchronously before settings I/O. A fast microphone can emit
        // recording-ready while the awaits below are in flight; resetting after
        // them would overwrite that event and leave the overlay stuck arming.
        if (overlayState === "recording" || overlayState === "streaming") {
          setCaptureReady(false);
          setStreamText({ committed: "", tentative: "" });
        }

        await syncLanguageFromSettings();
        // The Live panel flows downward from a top overlay and upward from a
        // bottom one; read the placement so the layout can flip to match.
        try {
          const settings = await commands.getAppSettings();
          if (settings.status === "ok") {
            setPosition(
              settings.data.overlay_position === "top" ? "top" : "bottom",
            );
          }
        } catch {
          // Keep the previous/default placement if settings can't be read.
        }
        setState(overlayState);
        if (overlayState === "streaming") {
          setPhase("listening");
          setWorkKind("transcribing");
          setLoadNoticeShown(false);
          setSession((s) => s + 1); // remount the card fresh for this session
        }
        setIsVisible(true);
      }),

      listen("hide-overlay", () => {
        setIsVisible(false);
        setCaptureReady(false);
        // A notice keeps rendering while it fades. Dropping the transcript here
        // stops a later notice from showing an old session's text.
        clearTimeout(fadeTimerRef.current);
        fadeTimerRef.current = setTimeout(() => {
          setNotice(null);
          setStreamText({ committed: "", tentative: "" });
        }, OVERLAY_FADE_MS);
      }),

      listen("recording-ready", () => setCaptureReady(true)),

      events.streamTextEvent.listen((event) => setStreamText(event.payload)),

      events.streamPhaseEvent.listen((event) => {
        const payload: StreamPhaseEvent = event.payload;
        setPhase(payload.phase);
        if (payload.kind) setWorkKind(payload.kind);
      }),

      // The backend ends every `loading_started` with exactly one of completed
      // or failed, so only those end a load. Other events (e.g. `unloaded` from
      // the idle watcher) aren't ordered against an in-flight load and must not
      // clear it.
      listen<ModelStateEvent>("model-state-changed", (event) => {
        const type = event.payload.event_type;
        if (type === "loading_started") {
          clearTimeout(modelLoadTimerRef.current);
          setModelLoading(true);
          setModelLoadSlow(false);
          modelLoadTimerRef.current = setTimeout(
            () => setModelLoadSlow(true),
            SLOW_MODEL_LOAD_MS,
          );
        } else if (type === "loading_completed" || type === "loading_failed") {
          clearTimeout(modelLoadTimerRef.current);
          setModelLoading(false);
          setModelLoadSlow(false);
        }
      }),
    ];

    return () => {
      listeners.forEach((listener) => void listener.then((stop) => stop()));
      clearTimeout(modelLoadTimerRef.current);
      clearTimeout(fadeTimerRef.current);
    };
  }, []);

  // Stick to the bottom as text streams in — but only while pinned, so a user who
  // has scrolled up to read history isn't yanked back down by the next chunk.
  useLayoutEffect(() => {
    const el = capRef.current;
    if (!el) return;
    if (pinnedRef.current) el.scrollTop = el.scrollHeight;
  }, [streamText, state, isVisible]);

  // `session` re-runs this when a new Live session starts mid-load (e.g. a
  // retry during a cold load), since the reset doesn't change the other deps.
  useEffect(() => {
    if (modelLoadSlow && state === "streaming") setLoadNoticeShown(true);
  }, [modelLoadSlow, state, session]);

  // Each fresh streaming session starts pinned to the bottom.
  useEffect(() => {
    pinnedRef.current = true;
  }, [session]);

  const shownNotice = notice && isNoticeState(state) ? notice : null;

  if (!isVisible && !shownNotice) return null;

  // Re-pin when the user is within ~a line of the bottom; unpin otherwise.
  const handleStreamScroll = () => {
    const el = capRef.current;
    if (!el) return;
    pinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 16;
  };

  const live = state === "streaming" || state === "live_notice";
  const hasText =
    streamText.committed.length > 0 || streamText.tentative.length > 0;
  const working = live
    ? phase === "working"
    : state === "transcribing" || state === "processing";
  const polishing = live ? workKind === "polishing" : state === "processing";
  // While listening, a slow model load opens the panel with a note where the
  // text would be, so speech that isn't transcribing yet doesn't look ignored.
  const loading =
    state === "streaming" && modelLoadSlow && !working && !hasText;
  // Keep the panel open whenever there's text — even while finalizing — so the
  // transcript stays put instead of collapsing mid-stream. Only fall back to the
  // small pill when there was no text to preserve.
  const open =
    live &&
    (hasText || (!shownNotice && (loading || (loadNoticeShown && !working))));

  const listeningRow = (
    <Row
      icon={
        <Mic
          aria-hidden
          size={16}
          strokeWidth={1.75}
          className={captureReady ? "text-accent" : "text-quiet opacity-50"}
        />
      }
    >
      <span role="status" className="sr-only">
        {t(captureReady ? "overlay.listening" : "overlay.starting")}
      </span>
      <LevelMeter key={session} ready={captureReady} />
    </Row>
  );

  const workingRow = (
    <Row
      icon={
        <LoaderCircle
          aria-hidden
          size={16}
          strokeWidth={1.75}
          className="text-quiet motion-safe:animate-spin"
        />
      }
    >
      <span role="status">
        {t(
          polishing
            ? "overlay.processing"
            : modelLoading
              ? "overlay.loadingModel"
              : "overlay.transcribing",
        )}
      </span>
    </Row>
  );

  // The whole card dismisses on a click; the button brings that to the keyboard.
  const noticeRow = shownNotice && (
    <button
      type="button"
      className="flex min-h-9 shrink-0 cursor-pointer items-center justify-center gap-2 px-3 py-0.5 text-start"
    >
      <NoticeBadgeIcon
        className={`size-4 shrink-0 ${
          shownNotice.level === "error" ? "text-error" : "text-warning"
        }`}
      />
      <span role="alert" className="line-clamp-2">
        {t(noticeDisplay(shownNotice.code).title)}
      </span>
    </button>
  );

  return (
    <div
      dir={direction}
      className={`fixed inset-0 flex justify-center ${
        position === "top" ? "items-start" : "items-end"
      }`}
    >
      <div
        key={session}
        onClick={
          shownNotice ? () => void commands.dismissOverlayNotice() : undefined
        }
        // The words sit on the far side of the row from the screen edge.
        className={`ov-card flex max-w-[calc(100%-2px)] shrink-0 overflow-hidden border border-edge bg-ground text-[13px] leading-4 text-print ${
          position === "top" ? "flex-col-reverse" : "flex-col"
        } ${open ? "w-98 rounded-panel" : "w-max min-w-42 rounded-[19px]"} ${
          isVisible ? "" : "opacity-0"
        }`}
      >
        {open && (
          // The margin lies outside the scrolling box, so that it always holds
          // whole lines.
          <div
            ref={capRef}
            onScroll={handleStreamScroll}
            className={`ov-words max-h-15 overflow-y-auto overscroll-contain px-3.5 text-[15px] leading-5 ${
              position === "top" ? "mb-2" : "mt-2"
            }`}
          >
            <p dir="auto">
              {loading ? (
                <span className="text-quiet">{t("overlay.loadingModel")}</span>
              ) : (
                !hasText && <span className="text-quiet">…</span>
              )}
              {streamText.committed && `${streamText.committed} `}
              <span className="text-quiet">{streamText.tentative}</span>
            </p>
          </div>
        )}
        {shownNotice ? noticeRow : working ? workingRow : listeningRow}
      </div>
    </div>
  );
};

export default RecordingOverlay;
