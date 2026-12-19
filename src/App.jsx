import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { activeLyricsIndex, lyricsText, parseSyncedLyrics } from "./lyrics.js";

const queueStorageKey = "radio-app-queue";
const listeningStorageKey = "radio-app-listening-ms";
const trackDatabaseName = "radio-app-audio";
const trackStoreName = "tracks";
const supportedExtensions = new Set(["mp3", "ogg", "flac"]);

let trackDatabasePromise;

async function requestJson(path, options) {
  const response = await fetch(path, options);
  let payload;
  try {
    payload = await response.json();
  } catch {
    const error = new Error(response.ok
      ? `The server returned an invalid response (${response.status}).`
      : `Request failed (${response.status}).`);
    error.status = response.status;
    error.retryAfter = response.headers.get("Retry-After");
    throw error;
  }
  if (!response.ok) {
    const error = new Error(payload.error || `Request failed (${response.status}).`);
    error.status = response.status;
    error.retryAfter = response.headers.get("Retry-After");
    throw error;
  }
  return payload;
}

function retryAfterTimestamp(value) {
  if (!value) return 0;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Date.now() + Math.max(0, seconds * 1000);
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? 0 : Math.max(Date.now(), timestamp);
}

function makeId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function artworkSearchTitle(filename) {
  const title = filename
    .replace(/\.[^./\\]+$/, "")
    .replace(/^\s*\d{1,3}[\s._-]+/, "")
    .trim();
  return title || filename;
}

function formatDuration(seconds) {
  const totalSeconds = Math.max(0, Math.floor(seconds || 0));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const remainder = totalSeconds % 60;
  return [hours, minutes, remainder]
    .map((value) => String(value).padStart(2, "0"))
    .join(":");
}

function readListeningTime() {
  try {
    const stored = Number(sessionStorage.getItem(listeningStorageKey) || 0);
    return Number.isFinite(stored) && stored >= 0 ? stored : 0;
  } catch {
    return 0;
  }
}

function openTrackDatabase() {
  if (!("indexedDB" in window)) {
    return Promise.reject(new Error("This browser does not support local audio storage."));
  }
  if (!trackDatabasePromise) {
    trackDatabasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(trackDatabaseName, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(trackStoreName)) {
          request.result.createObjectStore(trackStoreName, { keyPath: "id" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        trackDatabasePromise = null;
        reject(request.error || new Error("Could not open local audio storage."));
      };
      request.onblocked = () => {
        trackDatabasePromise = null;
        reject(new Error("Local audio storage is busy in another tab."));
      };
    });
  }
  return trackDatabasePromise;
}

async function saveTrack(trackId, file) {
  const database = await openTrackDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(trackStoreName, "readwrite");
    transaction.objectStore(trackStoreName).put({ id: trackId, title: file.name, blob: file });
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error || new Error("Could not save this audio file."));
    transaction.onabort = () => reject(transaction.error || new Error("Saving this audio file was interrupted."));
  });
}

async function loadTrack(trackId) {
  const database = await openTrackDatabase();
  return new Promise((resolve, reject) => {
    const request = database.transaction(trackStoreName, "readonly")
      .objectStore(trackStoreName)
      .get(trackId);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error || new Error("Could not read this audio file."));
  });
}

async function deleteTrack(trackId) {
  const database = await openTrackDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(trackStoreName, "readwrite");
    transaction.objectStore(trackStoreName).delete(trackId);
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error || new Error("Could not remove this audio file."));
    transaction.onabort = () => reject(transaction.error || new Error("Removing this audio file was interrupted."));
  });
}

function isValidQueueEntry(entry) {
  if (!entry || typeof entry !== "object" || typeof entry.id !== "string") {
    return false;
  }
  if (entry.type === "station") {
    return typeof entry.stationId === "string";
  }
  return (entry.type === "song" || entry.type === "track") &&
    typeof entry.trackId === "string" &&
    typeof entry.title === "string";
}

function Navigation({ isStats, account, setAccount, authLoading, authError }) {
  return (
    <>
      <header className="site-topline">
        <a className="brand-link" href="/" aria-label="Radio App home">
          Radio App <span>0.02</span>
        </a>
        <nav className="site-nav" aria-label="Main navigation">
          <a href="/" aria-current={!isStats ? "page" : undefined}>Player</a>
          <a href="/stats" aria-current={isStats ? "page" : undefined}>Stats</a>
        </nav>
      </header>
      <AccountPanel account={account} setAccount={setAccount} loading={authLoading} authError={authError} />
    </>
  );
}

function App() {
  const isStats = window.location.pathname.replace(/\/+$/, "") === "/stats";
  const [account, setAccount] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState("");

  useEffect(() => {
    let active = true;
    requestJson("/api/auth/me")
      .then(({ account: currentAccount }) => {
        if (active) setAccount(currentAccount);
      })
      .catch(() => {
        if (active) {
          setAccount(null);
          setAuthError("Could not check your account. Reload the page to try again.");
        }
      })
      .finally(() => {
        if (active) setAuthLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <main className="player">
      <Navigation
        isStats={isStats}
        account={account}
        setAccount={setAccount}
        authLoading={authLoading}
        authError={authError}
      />
      {isStats
        ? <StatsPage key={account?.id || "signed-out"} account={account} authLoading={authLoading} />
        : <PlayerPage key={account?.id || "signed-out"} account={account} />}
    </main>
  );
}

function AccountPanel({ account, setAccount, loading, authError }) {
  const [mode, setMode] = useState("login");
  const [message, setMessage] = useState("");
  const [error, setError] = useState(false);
  const [pendingAccounts, setPendingAccounts] = useState(null);
  const [working, setWorking] = useState(false);

  const submitCredentials = async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    setWorking(true);
    setMessage("");
    setError(false);
    try {
      const response = await requestJson(`/api/auth/${mode === "register" ? "register" : "login"}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: formData.get("email"),
          password: formData.get("password"),
        }),
      });
      form.reset();
      if (mode === "register") {
        setMessage(response.message);
      } else {
        setAccount(response.account);
        setMessage(`Signed in as ${response.account.email}.`);
      }
    } catch (requestError) {
      setMessage(requestError.message);
      setError(true);
    } finally {
      setWorking(false);
    }
  };

  const signOut = async () => {
    setWorking(true);
    setMessage("");
    try {
      await requestJson("/api/auth/logout", { method: "POST" });
      setAccount(null);
      setPendingAccounts(null);
      setMessage("You have signed out.");
    } catch (requestError) {
      setMessage(requestError.message);
      setError(true);
    } finally {
      setWorking(false);
    }
  };

  const loadPendingAccounts = async () => {
    setWorking(true);
    setMessage("");
    try {
      setPendingAccounts(await requestJson("/api/admin/pending-accounts"));
    } catch (requestError) {
      setMessage(requestError.message);
      setError(true);
    } finally {
      setWorking(false);
    }
  };

  const approveAccount = async (accountId) => {
    setWorking(true);
    setMessage("");
    try {
      await requestJson(`/api/admin/accounts/${encodeURIComponent(accountId)}/approve`, { method: "POST" });
      setPendingAccounts((items) => items.filter((item) => item.id !== accountId));
      setMessage("Account approved.");
    } catch (requestError) {
      setMessage(requestError.message);
      setError(true);
    } finally {
      setWorking(false);
    }
  };

  return (
    <section className="account-panel" aria-label="Account">
      {loading ? (
        <p className="account-message">Checking account…</p>
      ) : account ? (
        <>
          <div className="account-controls">
            <p className="account-message">
              Signed in as <strong>{account.email}</strong>
              {account.role === "admin" ? <span className="account-role">Administrator</span> : null}
            </p>
            <div className="account-actions">
              {account.role === "admin" && (
                <button
                  className="account-button"
                  type="button"
                  onClick={() => pendingAccounts === null ? void loadPendingAccounts() : setPendingAccounts(null)}
                  disabled={working}
                >
                  {pendingAccounts === null ? "Review sign-ups" : "Hide sign-ups"}
                </button>
              )}
              <button className="account-button" type="button" onClick={() => void signOut()} disabled={working}>
                Sign out
              </button>
            </div>
          </div>
          {pendingAccounts && (
            <div className="pending-accounts">
              <h2>Pending registrations</h2>
              {pendingAccounts.length === 0 ? (
                <p className="account-message">There are no accounts waiting for approval.</p>
              ) : (
                <ul>
                  {pendingAccounts.map((pending) => (
                    <li key={pending.id}>
                      <span>{pending.email}</span>
                      <button
                        className="account-button"
                        type="button"
                        onClick={() => void approveAccount(pending.id)}
                        disabled={working}
                      >
                        Approve
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </>
      ) : (
        <>
          <div className="account-mode-buttons">
            <button
              className="account-mode-button"
              type="button"
              aria-pressed={mode === "login"}
              onClick={() => { setMode("login"); setMessage(""); }}
            >
              Sign in
            </button>
            <button
              className="account-mode-button"
              type="button"
              aria-pressed={mode === "register"}
              onClick={() => { setMode("register"); setMessage(""); }}
            >
              Create account
            </button>
          </div>
          <form className="account-form" onSubmit={(event) => void submitCredentials(event)}>
            <label>
              Email
              <input name="email" type="email" maxLength="254" autoComplete="email" required />
            </label>
            <label>
              Password
              <input
                name="password"
                type="password"
                minLength={mode === "register" ? 12 : undefined}
                maxLength="128"
                autoComplete={mode === "register" ? "new-password" : "current-password"}
                required
              />
            </label>
            <button className="account-button account-submit" type="submit" disabled={working}>
              {working ? "Please wait…" : mode === "register" ? "Request account" : "Sign in"}
            </button>
          </form>
          {mode === "register" && (
            <p className="account-message">New registrations need administrator approval. Passwords are stored as salted hashes.</p>
          )}
        </>
      )}
      {authError && !account && <p className="account-message status-error" role="alert">{authError}</p>}
      {message && <p className={`account-message${error ? " status-error" : ""}`} role={error ? "alert" : "status"}>{message}</p>}
    </section>
  );
}

function PlayerPage({ account }) {
  const [stations, setStations] = useState([]);
  const [queue, setQueue] = useState([]);
  const [queueReady, setQueueReady] = useState(false);
  const [currentEntryId, setCurrentEntryId] = useState(null);
  const [listeningMs, setListeningMs] = useState(readListeningTime);
  const [playbackTime, setPlaybackTime] = useState(0);
  const [status, setStatus] = useState({ message: "Ready when you are.", error: false });
  const [stationError, setStationError] = useState("");
  const [isLoadingStations, setIsLoadingStations] = useState(true);
  const audioRef = useRef(null);
  const lyricsLineContainerRef = useRef(null);
  const activeLyricLineRef = useRef(null);
  const fileInputRef = useRef(null);
  const currentEntryRef = useRef(null);
  const currentEntryIdRef = useRef(null);
  const activeObjectUrlRef = useRef(null);
  const playRequestRef = useRef(0);
  const listeningTotalRef = useRef(listeningMs);
  const listeningSegmentStartRef = useRef(null);
  const sessionRef = useRef(null);
  const artworkLookupsRef = useRef(new Set());
  const artworkQueueRef = useRef(Promise.resolve());
  const lyricsLookupsRef = useRef(new Set());
  const lyricsQueueRef = useRef(Promise.resolve());
  const lyricsRetryAtRef = useRef(0);
  const [demoLyrics, setDemoLyrics] = useState({ status: "idle" });
  const stationsById = useMemo(() => new Map(stations.map((station) => [station.id, station])), [stations]);

  const showStatus = useCallback((message, error = false) => {
    setStatus({ message, error });
  }, []);

  const lookupSongArtwork = useCallback((entry) => {
    if (artworkLookupsRef.current.has(entry.id)) return;
    artworkLookupsRef.current.add(entry.id);
    setQueue((items) => items.map((item) => (
      item.id === entry.id ? { ...item, artworkStatus: "searching" } : item
    )));

    const title = artworkSearchTitle(entry.title);
    artworkQueueRef.current = artworkQueueRef.current.then(async () => {
      try {
        const artwork = await requestJson(`/api/music-artwork?title=${encodeURIComponent(title)}`);
        setQueue((items) => items.map((item) => (
          item.id === entry.id
            ? {
              ...item,
              artworkUrl: artwork.artworkUrl,
              artworkTitle: artwork.trackTitle,
              artworkArtist: artwork.artistName,
              artworkAlbum: artwork.albumName,
              artworkDuration: artwork.duration,
              artworkStatus: artwork.artworkUrl ? "found" : "not-found",
            }
            : item
        )));
      } catch (error) {
        setQueue((items) => items.map((item) => (
          item.id === entry.id ? { ...item, artworkStatus: "unavailable" } : item
        )));
        showStatus(`Cover art lookup failed for ${entry.title}: ${error.message}`, true);
      }
    });
  }, [showStatus]);

  const enqueueLyricsLookup = useCallback((path, onSuccess, onFailure) => {
    lyricsQueueRef.current = lyricsQueueRef.current.then(async () => {
      const delay = Math.max(750, lyricsRetryAtRef.current - Date.now());
      await new Promise((resolve) => window.setTimeout(resolve, delay));
      try {
        onSuccess(await requestJson(path));
      } catch (error) {
        lyricsRetryAtRef.current = Math.max(
          lyricsRetryAtRef.current,
          retryAfterTimestamp(error.retryAfter),
        );
        onFailure(error);
      }
    });
  }, []);

  const lookupSongLyrics = useCallback((entry) => {
    if (lyricsLookupsRef.current.has(entry.id)) return;
    lyricsLookupsRef.current.add(entry.id);
    setQueue((items) => items.map((item) => (
      item.id === entry.id ? { ...item, lyricsStatus: "searching" } : item
    )));

    const params = new URLSearchParams({
      trackName: entry.artworkTitle,
      artistName: entry.artworkArtist,
    });
    if (entry.artworkAlbum) params.set("albumName", entry.artworkAlbum);
    if (entry.artworkDuration) params.set("duration", String(entry.artworkDuration));
    enqueueLyricsLookup(`/api/music-lyrics?${params}`, (lyrics) => {
      setQueue((items) => items.map((item) => (
        item.id === entry.id
          ? {
            ...item,
            lyricsStatus: !lyrics.found
              ? "not-found"
              : lyrics.instrumental
                ? "instrumental"
                : lyricsText(lyrics)
                  ? "found"
                  : "not-found",
            lyricsPlain: lyrics.plainLyrics,
            lyricsSynced: lyrics.syncedLyrics,
          }
          : item
      )));
    }, (error) => {
      setQueue((items) => items.map((item) => (
        item.id === entry.id
          ? { ...item, lyricsStatus: "unavailable", lyricsError: error.message }
          : item
      )));
    });
  }, [enqueueLyricsLookup]);

  const loadPublicDomainLyrics = () => {
    if (demoLyrics.status === "searching" || demoLyrics.status === "found") return;
    setDemoLyrics({ status: "searching" });
    enqueueLyricsLookup("/api/public-domain-lyrics", (lyrics) => {
      setDemoLyrics({
        ...lyrics,
        status: !lyrics.found
          ? "not-found"
          : lyrics.instrumental
            ? "instrumental"
            : lyricsText(lyrics)
              ? "found"
              : "not-found",
      });
    }, (error) => {
      setDemoLyrics({ status: "unavailable", error: error.message });
    });
  };

  useEffect(() => {
    let active = true;
    setStations([]);
    setStationError("");
    setIsLoadingStations(true);
    requestJson("/api/stations")
      .then((data) => {
        if (active) setStations(data);
      })
      .catch((error) => {
        if (active) setStationError(error.message);
      })
      .finally(() => {
        if (active) setIsLoadingStations(false);
      });
    return () => {
      active = false;
    };
  }, [account?.id]);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(queueStorageKey) || "[]");
      if (!Array.isArray(saved)) {
        throw new Error("Saved queue is not a list.");
      }
      setQueue(saved.filter(isValidQueueEntry).map((entry) => ({
        ...entry,
        type: entry.type === "track" ? "song" : entry.type,
        artworkStatus: entry.artworkStatus === "searching" ? undefined : entry.artworkStatus,
        lyricsStatus: entry.lyricsStatus === "searching" ? undefined : entry.lyricsStatus,
      })));
    } catch {
      showStatus("The saved queue could not be read. You can start a new one.", true);
    }
    setQueueReady(true);
  }, [showStatus]);

  useEffect(() => {
    if (!queueReady) return;
    try {
      localStorage.setItem(queueStorageKey, JSON.stringify(queue));
    } catch {
      showStatus("Queue changes could not be saved in this browser.", true);
    }
  }, [queue, queueReady, showStatus]);

  useEffect(() => {
    if (stations.length === 0) return;
    setQueue((items) => {
      let changed = false;
      const migrated = items.map((entry) => {
        if (entry.type !== "station" || stationsById.has(entry.stationId)) return entry;
        const station = stations.find((item) => item.slug === entry.stationId);
        if (!station) return entry;
        changed = true;
        return { ...entry, stationId: station.id };
      });
      return changed ? migrated : items;
    });
  }, [stations, stationsById]);

  useEffect(() => {
    if (!queueReady) return;
    queue.forEach((entry) => {
      if (entry.type === "song" && !entry.artworkStatus) {
        lookupSongArtwork(entry);
      }
    });
  }, [lookupSongArtwork, queue, queueReady]);

  useEffect(() => {
    if (!queueReady) return;
    queue.forEach((entry) => {
      if (entry.type !== "song" || entry.lyricsStatus) return;
      if (entry.artworkArtist && entry.artworkTitle) {
        lookupSongLyrics(entry);
      } else if (entry.artworkStatus === "not-found" || entry.artworkStatus === "unavailable") {
        setQueue((items) => items.map((item) => (
          item.id === entry.id
            ? {
              ...item,
              lyricsStatus: entry.artworkStatus === "not-found" ? "no-artist" : "unavailable",
            }
            : item
        )));
      }
    });
  }, [lookupSongLyrics, queue, queueReady]);

  const elapsedForSession = useCallback((session) => {
    return session.totalMs + (
      session.segmentStartedAt === null ? 0 : performance.now() - session.segmentStartedAt
    );
  }, []);

  const reportSession = useCallback(async (session, force = false) => {
    if (!account?.id || session.accountId !== account.id) return;
    const totalSeconds = Math.floor(elapsedForSession(session) / 1000);
    if (!force && totalSeconds - session.lastAttemptedSeconds < 10) return;
    if (session.pending) {
      session.queuedSeconds = Math.max(session.queuedSeconds || 0, totalSeconds);
      session.queuedForce = session.queuedForce || force;
      return;
    }

    session.pending = true;
    session.lastAttemptedSeconds = totalSeconds;
    try {
      await requestJson("/api/listening-sessions", {
        method: "POST",
        keepalive: force,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: session.id,
          source: session.source,
          stationId: session.stationId,
          title: session.title,
          totalSeconds,
        }),
      });
      session.lastReportedSeconds = Math.max(session.lastReportedSeconds, totalSeconds);
    } catch (error) {
      showStatus(`Listening stats could not be saved: ${error.message}`, true);
    } finally {
      session.pending = false;
      if (
        session.queuedSeconds > session.lastReportedSeconds ||
        session.queuedForce
      ) {
        session.queuedSeconds = 0;
        session.queuedForce = false;
        void reportSession(session, true);
      }
    }
  }, [account?.id, elapsedForSession, showStatus]);

  const stopPlaybackSegment = useCallback((report = true) => {
    const now = performance.now();
    if (listeningSegmentStartRef.current !== null) {
      listeningTotalRef.current += now - listeningSegmentStartRef.current;
      listeningSegmentStartRef.current = null;
      setListeningMs(listeningTotalRef.current);
      try {
        sessionStorage.setItem(listeningStorageKey, String(listeningTotalRef.current));
      } catch {
        showStatus("Listening time cannot be saved for this browser session.", true);
      }
    }
    const session = sessionRef.current;
    if (session?.segmentStartedAt !== null && session) {
      session.totalMs += now - session.segmentStartedAt;
      session.segmentStartedAt = null;
    }
    if (report && session) void reportSession(session, true);
  }, [reportSession, showStatus]);

  const finishPlaybackSession = useCallback(() => {
    stopPlaybackSegment(false);
    const session = sessionRef.current;
    if (session) {
      void reportSession(session, true);
      sessionRef.current = null;
    }
  }, [reportSession, stopPlaybackSegment]);

  const releaseAudioSource = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    if (activeObjectUrlRef.current) {
      URL.revokeObjectURL(activeObjectUrlRef.current);
      activeObjectUrlRef.current = null;
    }
  }, []);

  const getEntryTitle = useCallback((entry) => {
    if (entry.type === "song") return entry.title;
    return stationsById.get(entry.stationId)?.name || "Unavailable station";
  }, [stationsById]);

  const playEntry = useCallback(async (entry, autoplay = true) => {
    const audio = audioRef.current;
    const requestId = ++playRequestRef.current;
    finishPlaybackSession();
    releaseAudioSource();
    currentEntryIdRef.current = entry.id;
    currentEntryRef.current = entry;
    setCurrentEntryId(entry.id);
    setPlaybackTime(0);
    showStatus(`Loading ${getEntryTitle(entry)}…`);

    let source;
    if (entry.type === "station") {
      const station = stationsById.get(entry.stationId);
      if (!station) {
        showStatus("This station is not available from the server.", true);
        return;
      }
      source = station.streamUrl;
    } else {
      try {
        const savedTrack = await loadTrack(entry.trackId);
        if (requestId !== playRequestRef.current) return;
        if (!savedTrack || !(savedTrack.blob instanceof Blob)) {
          showStatus(`${entry.title} is no longer available in this browser. Remove it and add the file again.`, true);
          return;
        }
        source = URL.createObjectURL(savedTrack.blob);
        activeObjectUrlRef.current = source;
      } catch (error) {
        if (requestId === playRequestRef.current) showStatus(error.message, true);
        return;
      }
    }

    if (requestId !== playRequestRef.current) return;
    audio.src = source;
    audio.load();
    if (!autoplay) {
      showStatus(`${getEntryTitle(entry)} is ready. Press play to resume.`);
      return;
    }
    try {
      await audio.play();
    } catch {
      if (requestId === playRequestRef.current) {
        showStatus("Playback did not start. Press play in the audio controls to try again.", true);
      }
    }
  }, [finishPlaybackSession, getEntryTitle, releaseAudioSource, showStatus, stationsById]);

  const handlePlaying = useCallback(() => {
    const entry = currentEntryRef.current;
    if (!entry) return;
    const now = performance.now();
    if (listeningSegmentStartRef.current === null) {
      listeningSegmentStartRef.current = now;
      const session = sessionRef.current;
      if (session?.entryId === entry.id) {
        session.segmentStartedAt = now;
      } else {
        const station = entry.type === "station" ? stationsById.get(entry.stationId) : null;
        const nextSession = {
          id: `${account?.id || "guest"}:${makeId()}`,
          accountId: account?.id || null,
          entryId: entry.id,
          source: entry.type === "station" ? "station" : "song",
          stationId: station?.id,
          title: getEntryTitle(entry),
          totalMs: 0,
          segmentStartedAt: now,
          lastAttemptedSeconds: -10,
          lastReportedSeconds: -1,
          pending: false,
          queuedSeconds: 0,
          queuedForce: false,
        };
        sessionRef.current = nextSession;
        void reportSession(nextSession, true);
      }
    }
    showStatus(`Playing ${getEntryTitle(entry)}.`);
  }, [account?.id, getEntryTitle, reportSession, showStatus, stationsById]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (listeningSegmentStartRef.current !== null) {
        const total = listeningTotalRef.current + performance.now() - listeningSegmentStartRef.current;
        setListeningMs(total);
      }
      const session = sessionRef.current;
      if (session?.segmentStartedAt !== null && session) {
        void reportSession(session);
      }
    }, 1000);
    const flush = () => {
      stopPlaybackSegment(false);
      if (sessionRef.current) void reportSession(sessionRef.current, true);
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pagehide", flush);
      finishPlaybackSession();
    };
  }, [finishPlaybackSession, reportSession, stopPlaybackSegment]);

  useEffect(() => {
    if (sessionRef.current && sessionRef.current.accountId !== (account?.id || null)) {
      stopPlaybackSegment(false);
      sessionRef.current = null;
      audioRef.current?.pause();
    }
  }, [account?.id, stopPlaybackSegment]);

  const addStation = (station) => {
    const entry = { id: makeId(), type: "station", stationId: station.id };
    setQueue((items) => [...items, entry]);
    showStatus(`${station.name} added to your queue.`);
  };

  const addCustomStation = async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    const stationInput = {
      name: formData.get("name"),
      streamUrl: formData.get("streamUrl"),
      provider: formData.get("provider"),
      genre: formData.get("genre"),
    };

    try {
      const station = await requestJson("/api/stations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(stationInput),
      });
      setStations((items) => [...items, station]);
      setQueue((items) => [...items, { id: makeId(), type: "station", stationId: station.id }]);
      form.reset();
      showStatus(`${station.name} saved and added to your queue.`);
    } catch (error) {
      showStatus(`Could not add station: ${error.message}`, true);
    }
  };

  const addAudioFiles = async (files) => {
    let added = 0;
    let skipped = 0;
    let failed = 0;
    for (const file of files) {
      const extension = file.name.split(".").pop().toLowerCase();
      if (!supportedExtensions.has(extension)) {
        skipped += 1;
        continue;
      }
      const trackId = makeId();
      try {
        await saveTrack(trackId, file);
        setQueue((items) => [...items, {
          id: makeId(),
          type: "song",
          trackId,
          title: file.name,
        }]);
        added += 1;
      } catch (error) {
        failed += 1;
        showStatus(`Could not add ${file.name}: ${error.message}`, true);
      }
    }
    if (added || skipped || failed) {
      const summary = [
        `${added} audio file${added === 1 ? "" : "s"} added`,
        skipped ? `${skipped} unsupported skipped` : null,
        failed ? `${failed} could not be saved` : null,
      ].filter(Boolean).join("; ");
      showStatus(`${summary}${skipped ? ". Choose MP3, OGG, or FLAC." : "."}`, skipped > 0 || failed > 0);
    }
  };

  const moveEntry = (entryId, offset) => {
    setQueue((items) => {
      const index = items.findIndex((entry) => entry.id === entryId);
      const target = index + offset;
      if (index < 0 || target < 0 || target >= items.length) return items;
      const next = [...items];
      const [entry] = next.splice(index, 1);
      next.splice(target, 0, entry);
      return next;
    });
  };

  const removeEntry = async (entry) => {
    if (entry.id === currentEntryIdRef.current) {
      ++playRequestRef.current;
      finishPlaybackSession();
      releaseAudioSource();
      currentEntryIdRef.current = null;
      currentEntryRef.current = null;
      setCurrentEntryId(null);
    }
    setQueue((items) => items.filter((item) => item.id !== entry.id));
    if (entry.type === "song") {
      try {
        await deleteTrack(entry.trackId);
      } catch (error) {
        showStatus(error.message, true);
        return;
      }
    }
    showStatus(`${getEntryTitle(entry)} removed from your queue.`);
  };

  const playAdjacent = (direction) => {
    if (queue.length === 0) {
      showStatus("Add a station or song to your queue first.");
      return;
    }
    const index = queue.findIndex((entry) => entry.id === currentEntryIdRef.current);
    const nextIndex = index === -1
      ? (direction > 0 ? 0 : queue.length - 1)
      : index + direction;
    if (nextIndex < 0 || nextIndex >= queue.length) {
      showStatus(direction > 0 ? "You are at the end of the queue." : "You are at the start of the queue.");
      return;
    }
    void playEntry(queue[nextIndex]);
  };

  const handleEnded = () => {
    finishPlaybackSession();
    const index = queue.findIndex((entry) => entry.id === currentEntryIdRef.current);
    const next = queue[index + 1];
    if (next?.type === "song") {
      void playEntry(next);
    } else {
      showStatus("Track finished. Use Next to continue through your queue.");
    }
  };

  const currentEntry = queue.find((entry) => entry.id === currentEntryId);
  const syncedLyrics = useMemo(
    () => parseSyncedLyrics(currentEntry?.lyricsSynced),
    [currentEntry?.lyricsSynced],
  );
  const activeSyncedLyricIndex = activeLyricsIndex(syncedLyrics, playbackTime);
  useEffect(() => {
    const line = activeLyricLineRef.current;
    const container = lyricsLineContainerRef.current;
    if (!line || !container) return;
    const lineRect = line.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();
    container.scrollTop += lineRect.top - containerRect.top -
      (container.clientHeight - line.clientHeight) / 2;
  }, [activeSyncedLyricIndex, currentEntryId]);

  const currentStation = currentEntry?.type === "station"
    ? stationsById.get(currentEntry.stationId)
    : null;

  return (
    <>
      <header className="page-header">
        <div className="hero">
          <p className="eyebrow">MERN radio <span>·</span> v0.02</p>
          <h1>Find your frequency.</h1>
          <p className="intro">Live radio and your own music, together in one listening queue.</p>
        </div>
        <aside className="listening-clock" aria-label="Total listening time this session">
          <span className="clock-label">Listening time</span>
          <strong>{formatDuration(Math.floor(listeningMs / 1000))}</strong>
          <span className="clock-caption">this session</span>
        </aside>
      </header>

      <section className="station-section" aria-labelledby="stations-heading">
        <div className="section-heading">
          <div>
            <p className="section-kicker">Live radio · MongoDB</p>
            <h2 id="stations-heading">Choose a station</h2>
          </div>
          <p className="section-note">Add a station to your queue, then press play.</p>
        </div>
        {stationError && <p className="inline-error" role="alert">Could not load stations: {stationError}</p>}
        {isLoadingStations ? (
          <p className="empty-state">Loading stations…</p>
        ) : (
          <div className="stations">
            {stations.map((station, index) => (
              <article className="station-card" key={station.id}>
                <div className="station-top">
                  <span className="station-number">{String(index + 1).padStart(2, "0")}</span>
                  <span className="stream-label"><span className="stream-dot" />Live stream</span>
                </div>
                <h3>{station.name}</h3>
                <p className="station-description">{station.provider} <span>·</span> {station.genre}</p>
                <button className="add-station" type="button" onClick={() => addStation(station)}>
                  Add to queue <span aria-hidden="true">+</span>
                </button>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="custom-station-panel" aria-labelledby="custom-station-heading">
        <div className="section-heading compact-heading">
          <div>
            <p className="section-kicker">Bring your own radio</p>
            <h2 id="custom-station-heading">Add a custom station</h2>
          </div>
        </div>
        {account ? <form className="custom-station-form" onSubmit={(event) => void addCustomStation(event)}>
          <label>
            Station name
            <input name="name" type="text" minLength="2" maxLength="80" autoComplete="off" required />
          </label>
          <label>
            HTTPS stream URL
            <input
              name="streamUrl"
              type="url"
              inputMode="url"
              placeholder="https://radio.example/live.mp3"
              autoComplete="url"
              required
            />
          </label>
          <label>
            Provider <span>(optional)</span>
            <input name="provider" type="text" maxLength="80" placeholder="Custom" />
          </label>
          <label>
            Genre <span>(optional)</span>
            <input name="genre" type="text" maxLength="80" placeholder="Your favorite sound" />
          </label>
          <button className="add-station custom-station-submit" type="submit">
            Save and queue station <span aria-hidden="true">+</span>
          </button>
        </form> : <p className="custom-station-note">Sign in to save custom stations to your account.</p>}
        <p className="custom-station-note">Only HTTPS stream URLs are accepted. Custom stations are private to your account; built-in stations remain shared.</p>
      </section>

      <div className="library-queue">
        <section className="music-panel" aria-labelledby="music-heading">
          <div className="section-heading compact-heading">
            <div>
              <p className="section-kicker">Your library</p>
              <h2 id="music-heading">Add your music</h2>
            </div>
          </div>
          <p className="panel-copy">Choose MP3, OGG, or FLAC files from this device. They stay in this browser.</p>
          <button className="upload-button" type="button" onClick={() => fileInputRef.current?.click()}>
            Choose audio files <span aria-hidden="true">+</span>
          </button>
          <input
            ref={fileInputRef}
            className="visually-hidden"
            type="file"
            accept=".mp3,.ogg,.flac,audio/mpeg,audio/ogg,audio/flac"
            multiple
            onChange={(event) => {
              const files = Array.from(event.target.files || []);
              event.target.value = "";
              void addAudioFiles(files);
            }}
          />
          <p className="format-note">FLAC playback depends on your browser. Song titles are searched with Apple’s iTunes API for cover art; audio files stay local.</p>
          <div className="lyrics-demo">
            <p className="section-kicker">Public-domain lyrics sample</p>
            <h3>Auld Lang Syne <span>· Traditional</span></h3>
            <button
              className="lyrics-demo-button"
              type="button"
              onClick={loadPublicDomainLyrics}
              disabled={demoLyrics.status === "searching" || demoLyrics.status === "found"}
            >
              {demoLyrics.status === "searching" ? "Loading lyrics…" : demoLyrics.status === "found" ? "Lyrics loaded" : "Load sample lyrics"}
            </button>
            {demoLyrics.status === "found" && (
              <>
                <pre className="lyrics-text">{lyricsText(demoLyrics)}</pre>
                <LyricsAttribution />
              </>
            )}
            {demoLyrics.status === "instrumental" && <p className="lyrics-message">This recording is instrumental.</p>}
            {demoLyrics.status === "not-found" && <p className="lyrics-message">No lyrics were found for this sample.</p>}
            {demoLyrics.status === "unavailable" && <p className="lyrics-message status-error">{demoLyrics.error}</p>}
          </div>
        </section>

        <section className="queue-panel" aria-labelledby="queue-heading">
          <div className="section-heading compact-heading">
            <div>
              <p className="section-kicker">Up next</p>
              <h2 id="queue-heading">Your queue</h2>
            </div>
            <span className="queue-count">{queue.length} {queue.length === 1 ? "item" : "items"}</span>
          </div>
          {queue.length === 0 ? (
            <p className="empty-state">Your queue is empty. Add a station or some music to get started.</p>
          ) : (
            <ol className="queue-list">
              {queue.map((entry, index) => (
                <li
                  className={`queue-item${entry.id === currentEntryId ? " queue-item-current" : ""}`}
                  key={entry.id}
                  aria-current={entry.id === currentEntryId ? "true" : undefined}
                >
                  <div className="queue-item-details">
                    <span className="queue-number">{String(index + 1).padStart(2, "0")}</span>
                    <div className="queue-item-text">
                      <strong className="queue-item-title">{getEntryTitle(entry)}</strong>
                      <span className="queue-item-subtitle">{entry.type === "station" ? "Live station" : "Local song"}</span>
                    </div>
                  </div>
                  <div className="queue-actions">
                    <button className="queue-action" type="button" onClick={() => void playEntry(entry)}>Play</button>
                    <button className="queue-action" type="button" aria-label={`Move ${getEntryTitle(entry)} up`} disabled={index === 0} onClick={() => moveEntry(entry.id, -1)}>↑</button>
                    <button className="queue-action" type="button" aria-label={`Move ${getEntryTitle(entry)} down`} disabled={index === queue.length - 1} onClick={() => moveEntry(entry.id, 1)}>↓</button>
                    <button className="queue-action" type="button" aria-label={`Remove ${getEntryTitle(entry)}`} onClick={() => void removeEntry(entry)}>×</button>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>

      <section className="player-panel" aria-label="Audio player">
        <NowPlayingArtwork
          key={`${currentEntry?.id || "empty"}:${currentEntry?.artworkUrl || ""}`}
          entry={currentEntry}
        />
        <div className="now-playing">
          <span className="section-kicker">Now playing</span>
          <strong>{currentEntry ? getEntryTitle(currentEntry) : "Nothing playing"}</strong>
          <span className="current-subtitle">
            {currentEntry?.type === "song"
              ? currentEntry.artworkArtist
                ? `${currentEntry.artworkArtist} · Local audio`
                : currentEntry.artworkStatus === "searching"
                  ? "Searching iTunes for cover art…"
                  : "Local audio"
              : currentStation
                ? `${currentStation.provider} · Live radio`
                : "Choose something from your queue."}
          </span>
        </div>
        <div className="player-controls">
          <button className="transport-button" type="button" aria-label="Play previous queue item" title="Previous" onClick={() => playAdjacent(-1)}>|&lt;</button>
          <audio
            ref={audioRef}
            controls
            preload="none"
            aria-label="Audio playback"
            onLoadedMetadata={(event) => setPlaybackTime(event.currentTarget.currentTime)}
            onTimeUpdate={(event) => setPlaybackTime(event.currentTarget.currentTime)}
            onSeeked={(event) => setPlaybackTime(event.currentTarget.currentTime)}
            onPlaying={handlePlaying}
            onPause={() => stopPlaybackSegment(true)}
            onWaiting={() => {
              stopPlaybackSegment(true);
              showStatus("Buffering audio…");
            }}
            onStalled={() => {
              stopPlaybackSegment(true);
              showStatus("The stream has stalled. Waiting for audio…", true);
            }}
            onEnded={handleEnded}
            onError={(event) => {
              stopPlaybackSegment(true);
              if (event.currentTarget.error) {
                showStatus("This audio could not be played. Check the stream or use a format supported by your browser.", true);
              }
            }}
          >
            Your browser does not support HTML audio.
          </audio>
          <button className="transport-button" type="button" aria-label="Play next queue item" title="Next" onClick={() => playAdjacent(1)}>&gt;|</button>
        </div>
      </section>

      <section className="lyrics-panel" aria-labelledby="lyrics-heading" aria-live="polite">
        <div className="section-heading compact-heading">
          <div>
            <p className="section-kicker">Now playing</p>
            <h2 id="lyrics-heading">Lyrics</h2>
          </div>
          {currentEntry?.type === "song" && currentEntry.artworkArtist && (
            <span className="queue-count">{currentEntry.artworkArtist}</span>
          )}
        </div>
        {!currentEntry || currentEntry.type !== "song" ? (
          <p className="lyrics-message">Play a local song to look up its lyrics.</p>
        ) : currentEntry.lyricsStatus === "searching" ? (
          <p className="lyrics-message">Looking up lyrics on LRCLIB…</p>
        ) : currentEntry.lyricsStatus === "found" ? (
          <>
            {syncedLyrics.length > 0 ? (
              <ol className="lyrics-lines" ref={lyricsLineContainerRef} aria-label="Synchronized lyrics">
                {syncedLyrics.map((line, index) => (
                  <li
                    className={`lyric-line${index === activeSyncedLyricIndex ? " lyric-line-active" : ""}`}
                    key={`${line.time}:${index}`}
                    aria-current={index === activeSyncedLyricIndex ? "true" : undefined}
                    ref={index === activeSyncedLyricIndex ? activeLyricLineRef : null}
                  >
                    {line.text}
                  </li>
                ))}
              </ol>
            ) : (
              <>
                <p className="lyrics-message">LRCLIB has no timed lyrics for this track; showing plain lyrics.</p>
                <pre className="lyrics-text">{lyricsText({
                  plainLyrics: currentEntry.lyricsPlain,
                  syncedLyrics: currentEntry.lyricsSynced,
                })}</pre>
              </>
            )}
            <LyricsAttribution />
          </>
        ) : currentEntry.lyricsStatus === "instrumental" ? (
          <p className="lyrics-message">This track is marked as instrumental.</p>
        ) : currentEntry.lyricsStatus === "not-found" ? (
          <p className="lyrics-message">No lyrics were found for this track.</p>
        ) : currentEntry.lyricsStatus === "no-artist" ? (
          <p className="lyrics-message">Could not identify the artist, so LRCLIB could not be searched.</p>
        ) : currentEntry.lyricsStatus === "unavailable" ? (
          <p className="lyrics-message status-error">{currentEntry.lyricsError || "The lyrics service is unavailable."}</p>
        ) : (
          <p className="lyrics-message">Waiting for track information…</p>
        )}
      </section>

      <p className={`status-message${status.error ? " status-error" : ""}`} role="status" aria-live="polite">{status.message}</p>
      <footer>Stations and listening stats are served by the Radio API. Your local audio files are never uploaded.</footer>
    </>
  );
}

function StatsPage({ account, authLoading }) {
  const [stats, setStats] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    if (authLoading) return undefined;
    if (!account) {
      setStats(null);
      setLoading(false);
      setError("");
      return undefined;
    }
    let active = true;
    setStats(null);
    setLoading(true);
    requestJson("/api/stats")
      .then((data) => {
        if (active) {
          setStats(data);
          setError("");
        }
      })
      .catch((requestError) => {
        if (active) setError(requestError.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [account?.id, authLoading, refreshKey]);

  return (
    <>
      <header className="stats-header">
        <div>
          <p className="eyebrow">Radio App <span>·</span> Listening insights</p>
          <h1>Your listening stats.</h1>
          <p className="intro">Playback time from this Radio App database.</p>
        </div>
        <button className="refresh-button" type="button" onClick={() => setRefreshKey((key) => key + 1)}>Refresh stats</button>
      </header>
      {!authLoading && !account && <p className="empty-state">Sign in to view your private listening history and statistics.</p>}
      {error && <p className="inline-error" role="alert">Could not load listening stats: {error}</p>}
      {loading && !stats ? (
        <p className="empty-state">Loading your stats…</p>
      ) : stats ? (
        <>
          <section className="stats-overview" aria-label="Listening overview">
            <article className="stat-card">
              <span>Total listening time</span>
              <strong>{formatDuration(stats.totalSeconds)}</strong>
            </article>
            <article className="stat-card">
              <span>Listening sessions</span>
              <strong>{stats.sessionCount}</strong>
            </article>
            <article className="stat-card">
              <span>Radio stations played</span>
              <strong>{stats.stations.length}</strong>
            </article>
          </section>

          <div className="stats-columns">
            <StatsList
              title="Most played stations"
              kicker="Radio"
              entries={stats.stations}
              renderTitle={(station) => station.name}
            />
            <StatsList
              title="Most played songs"
              kicker="Your music"
              entries={stats.songs}
              renderTitle={(song) => song.title}
            />
          </div>

          <section className="stats-table-panel" aria-labelledby="recent-heading">
            <div className="section-heading compact-heading">
              <div>
                <p className="section-kicker">Activity</p>
                <h2 id="recent-heading">Recent listening</h2>
              </div>
            </div>
            {stats.recentSessions.length === 0 ? (
              <p className="empty-state">Your listening history will appear here.</p>
            ) : (
              <ol className="recent-list">
                {stats.recentSessions.map((session, index) => (
                  <li className="recent-item" key={`${session.updatedAt}-${index}`}>
                    <div>
                      <strong>{session.title}</strong>
                      <span>{session.source === "station" ? session.stationName || "Radio station" : "Local song"}</span>
                    </div>
                    <time dateTime={session.updatedAt}>{new Date(session.updatedAt).toLocaleString()}</time>
                    <span>{formatDuration(session.totalSeconds)}</span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </>
      ) : null}
      <footer>Stats are calculated from listening sessions saved by the backend.</footer>
    </>
  );
}

function StatsList({ title, kicker, entries, renderTitle }) {
  return (
    <section className="stats-list-panel">
      <div className="section-heading compact-heading">
        <div>
          <p className="section-kicker">{kicker}</p>
          <h2>{title}</h2>
        </div>
      </div>
      {entries.length === 0 ? (
        <p className="empty-state">Nothing recorded yet.</p>
      ) : (
        <ol className="stats-list">
          {entries.map((entry, index) => (
            <li className="stats-list-item" key={entry.id || entry.title}>
              <span className="queue-number">{String(index + 1).padStart(2, "0")}</span>
              <strong>{renderTitle(entry)}</strong>
              <span>{formatDuration(entry.totalSeconds)}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function NowPlayingArtwork({ entry }) {
  const [failed, setFailed] = useState(false);
  if (entry?.type === "song" && entry.artworkUrl && !failed) {
    return (
      <img
        className="now-playing-artwork"
        src={entry.artworkUrl}
        alt={`Cover art for ${entry.artworkTitle || entry.title}`}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
      />
    );
  }

  let note = "Local audio";
  if (failed) {
    note = "Cover image unavailable";
  } else if (!entry) {
    note = "Nothing playing";
  } else if (entry.type === "station") {
    note = "Live radio";
  } else if (entry.artworkStatus === "searching") {
    note = "Finding cover art";
  } else if (entry.artworkStatus === "not-found") {
    note = "No cover found";
  } else if (entry.artworkStatus === "unavailable") {
    note = "Artwork unavailable";
  }

  return (
    <div className="artwork-placeholder" aria-label={note}>
      <strong aria-hidden="true">♫</strong>
      <span>{note}</span>
    </div>
  );
}

function LyricsAttribution() {
  return (
    <p className="lyrics-attribution">
      Lyrics provided by <a href="https://lrclib.net" target="_blank" rel="noreferrer">LRCLIB</a>.
    </p>
  );
}

export default App;
