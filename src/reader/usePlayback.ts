import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";

export const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2];

/** Called with the position on every frame while playing, and on each jump. */
type Listener = (time: number, jumped: boolean) => void;

export interface Playback {
  playing: boolean;
  /** Seconds; what the file itself says once it is loaded. */
  duration: number;
  speed: number;
  /** The recording cannot be played, usually because its file is gone. */
  missing: boolean;
  /** There is an original, but what plays is the poorer recording made from it. */
  basic: boolean;
  time: () => number;
  toggle: () => void;
  seek: (time: number) => void;
  setSpeed: (speed: number) => void;
  /**
   * Plays one stretch and stops at its end, `rate` times as fast. `onEnd` is
   * not called if something else is played or done before.
   */
  playPart: (
    from: number,
    to: number,
    rate?: number,
    onEnd?: () => void,
  ) => void;
  /** Stops a stretch that is being played. */
  stopPart: () => void;
  /** Plays without an end set, as after `toggle`, not only a stretch. */
  runsOn: () => boolean;
  /** Stops for good, because the file is being deleted. */
  eject: () => void;
  /** Runs `listener` at once and then on every change; returns the way out. */
  listen: (listener: Listener) => () => void;
}

const POSITIONS_KEY = "transcriber.positions";
const POSITIONS_KEPT = 200;

const readPositions = (): [number, number][] => {
  try {
    const stored: unknown = JSON.parse(
      localStorage.getItem(POSITIONS_KEY) ?? "[]",
    );
    return Array.isArray(stored) ? stored : [];
  } catch {
    return [];
  }
};

// A lecture is rarely heard in one go, so each recording stays where it was stopped.
const storePosition = (id: number, time: number) => {
  const others = readPositions().filter(([other]) => other !== id);
  try {
    localStorage.setItem(
      POSITIONS_KEY,
      JSON.stringify([[id, time], ...others].slice(0, POSITIONS_KEPT)),
    );
  } catch {
    // Without storage it starts at the beginning next time.
  }
};

// So that somebody can find out why the sound is poor.
const reportUnplayable = (name: string, error: MediaError | null) => {
  const extension = name.slice(name.lastIndexOf("."));
  const reason = `media error ${error?.code} ${error?.message ?? ""}`.trim();
  void invoke("plugin:log|log", {
    level: 4, // a warning
    message: `Cannot play the original sound (${extension}): ${reason}`,
  });
};

/**
 * Plays one recording at a time: the sound as it came if there is one, else,
 * or if that cannot be played, the recording made from it.
 */
export const usePlayback = (
  id: number | null,
  fileName: string | null,
  originalName: string | null,
  knownDuration: number,
): Playback => {
  const audioRef = useRef<HTMLAudioElement>();
  const audio = (audioRef.current ??= new Audio());
  const listeners = useRef(new Set<Listener>());
  // Where to go once the file is loaded; until then, where it stands.
  const target = useRef<number | null>(0);
  // The files still to try, and whether the person wants to hear them.
  const rest = useRef<string[]>([]);
  const current = useRef("");
  const wanted = useRef(false);
  /** The stretch being played: where it ends and what comes then. */
  const part = useRef<{ to: number; onEnd?: () => void } | null>(null);
  const [playing, setPlaying] = useState(false);
  const [missing, setMissing] = useState(false);
  const [basic, setBasic] = useState(false);
  const [speed, setSpeedState] = useState(1);
  const [loadedDuration, setLoadedDuration] = useState<number | null>(null);

  const time = useCallback(() => target.current ?? audio.currentTime, [audio]);
  const tell = useCallback(
    (jumped: boolean) =>
      listeners.current.forEach((listener) => listener(time(), jumped)),
    [time],
  );

  const play = useCallback(() => {
    wanted.current = true;
    audio.play().catch((error) => {
      console.warn("Could not play the recording:", error);
    });
  }, [audio]);

  /** Loads the next file there is to try. */
  const load = useCallback(() => {
    const name = rest.current.shift();
    if (name === undefined) {
      setMissing(true);
      return;
    }
    current.current = name;
    audio.src = convertFileSrc(name, "recording");
    audio.load();
    if (wanted.current) play();
  }, [audio, play]);

  /** Forgets the stretch, so that what plays now plays on. */
  const leavePart = useCallback(() => {
    if (!part.current) return;
    part.current = null;
    audio.playbackRate = audio.defaultPlaybackRate;
  }, [audio]);

  useEffect(() => {
    let frame = 0;
    const endPart = () => {
      const now = part.current;
      if (!now || audio.seeking || audio.currentTime < now.to) return;
      leavePart();
      wanted.current = false;
      audio.pause();
      now.onEnd?.();
    };
    const run = () => {
      endPart();
      tell(false);
      // What `endPart` led to may have started its own frames.
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(run);
    };
    const onPlay = () => {
      setPlaying(true);
      cancelAnimationFrame(frame);
      run();
    };
    const onPause = () => {
      setPlaying(false);
      cancelAnimationFrame(frame);
      tell(false);
    };
    const onLoaded = () => {
      if (Number.isFinite(audio.duration)) setLoadedDuration(audio.duration);
      if (target.current !== null) {
        audio.currentTime = target.current;
        target.current = null;
      }
    };
    const onError = () => {
      // Taking the file away is no failure.
      if (!audio.getAttribute("src")) return;
      target.current ??= audio.currentTime;
      // Something left to try means that it was the original that failed.
      if (rest.current.length > 0) {
        reportUnplayable(current.current, audio.error);
        setBasic(true);
      }
      load();
    };
    const onEnded = () => {
      wanted.current = false;
    };
    // Frames stop while the window is hidden, this does not.
    audio.addEventListener("timeupdate", endPart);
    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onPause);
    // Loading another file drops a `pause` that has not been told yet.
    audio.addEventListener("emptied", onPause);
    audio.addEventListener("ended", onEnded);
    audio.addEventListener("loadedmetadata", onLoaded);
    audio.addEventListener("error", onError);
    return () => {
      cancelAnimationFrame(frame);
      audio.pause();
      audio.removeEventListener("timeupdate", endPart);
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("emptied", onPause);
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("loadedmetadata", onLoaded);
      audio.removeEventListener("error", onError);
    };
  }, [audio, tell, load, leavePart]);

  useEffect(() => {
    if (id === null || fileName === null) return;
    setMissing(false);
    setBasic(false);
    setLoadedDuration(null);
    target.current = readPositions().find(([other]) => other === id)?.[1] ?? 0;
    tell(true);
    rest.current = originalName ? [originalName, fileName] : [fileName];
    wanted.current = false;
    load();
    const store = () => storePosition(id, time());
    window.addEventListener("pagehide", store);
    return () => {
      rest.current = [];
      window.removeEventListener("pagehide", store);
      store();
      leavePart();
      audio.pause();
      audio.removeAttribute("src");
    };
  }, [audio, id, fileName, originalName, load, tell, time, leavePart]);

  // The times of the words are those of the recording, and so is its length.
  const duration = knownDuration || (loadedDuration ?? 0);

  const moveTo = useCallback(
    (to: number) => {
      const end =
        knownDuration || (Number.isFinite(audio.duration) ? audio.duration : 0);
      const next = Math.min(Math.max(0, to), Math.max(0, end));
      if (audio.readyState >= HTMLMediaElement.HAVE_METADATA) {
        target.current = null;
        audio.currentTime = next;
      } else {
        target.current = next;
      }
      tell(true);
    },
    [audio, knownDuration, tell],
  );

  const seek = useCallback(
    (to: number) => {
      leavePart();
      moveTo(to);
    },
    [leavePart, moveTo],
  );

  const playPart = useCallback(
    (from: number, to: number, rate = 1, onEnd?: () => void) => {
      // Set before the jump, so that who hears of it knows about the stretch.
      part.current = { to: Math.min(to, knownDuration || to), onEnd };
      moveTo(from);
      audio.playbackRate = audio.defaultPlaybackRate * rate;
      play();
    },
    [audio, knownDuration, moveTo, play],
  );

  const stopPart = useCallback(() => {
    if (!part.current) return;
    leavePart();
    wanted.current = false;
    audio.pause();
  }, [audio, leavePart]);

  const runsOn = useCallback(() => !audio.paused && !part.current, [audio]);

  const toggle = useCallback(() => {
    leavePart();
    if (!audio.paused) {
      wanted.current = false;
      audio.pause();
      return;
    }
    // At the very end, play again from the start.
    if (audio.duration && audio.currentTime >= audio.duration - 0.05) seek(0);
    play();
  }, [audio, seek, play, leavePart]);

  const setSpeed = useCallback(
    (next: number) => {
      // Loading a new file resets the rate to the default one.
      audio.defaultPlaybackRate = next;
      audio.playbackRate = next;
      setSpeedState(next);
    },
    [audio],
  );

  const eject = useCallback(() => {
    rest.current = [];
    wanted.current = false;
    audio.pause();
    audio.removeAttribute("src");
    setMissing(true);
  }, [audio]);

  const listen = useCallback(
    (listener: Listener) => {
      listeners.current.add(listener);
      listener(time(), false);
      return () => {
        listeners.current.delete(listener);
      };
    },
    [time],
  );

  return useMemo(
    () => ({
      playing,
      duration,
      speed,
      missing,
      basic,
      time,
      toggle,
      seek,
      setSpeed,
      playPart,
      stopPart,
      runsOn,
      eject,
      listen,
    }),
    [
      playing,
      duration,
      speed,
      missing,
      basic,
      time,
      toggle,
      seek,
      setSpeed,
      playPart,
      stopPart,
      runsOn,
      eject,
      listen,
    ],
  );
};
