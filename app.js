const stations = {
  "groove-salad": {
    name: "Groove Salad",
    description: "SomaFM · Ambient and downtempo",
    url: "https://ice1.somafm.com/groovesalad-128-mp3",
  },
  "drone-zone": {
    name: "Drone Zone",
    description: "SomaFM · Atmospheric textures",
    url: "https://ice1.somafm.com/dronezone-128-mp3",
  },
  "def-con": {
    name: "DEF CON",
    description: "SomaFM · Electronic underground",
    url: "https://ice1.somafm.com/defcon-128-mp3",
  },
};

const databaseName = "radio-app-audio";
const trackStoreName = "tracks";
const queueStorageKey = "radio-app-queue";
const activeStorageKey = "radio-app-active-entry";
const listeningStorageKey = "radio-app-listening-ms";
const supportedExtensions = new Set(["mp3", "ogg", "flac"]);

const audio = document.querySelector("#audio-player");
const queueList = document.querySelector("#queue-list");
const queueEmpty = document.querySelector("#queue-empty");
const queueCount = document.querySelector("#queue-count");
const statusMessage = document.querySelector("#status-message");
const listeningTime = document.querySelector("#listening-time");
const currentTitle = document.querySelector("#current-title");
const currentSubtitle = document.querySelector("#current-subtitle");
const fileInput = document.querySelector("#audio-files");

let queue = [];
let currentEntryId = null;
let databasePromise = null;
let activeObjectUrl = null;
let playRequest = 0;
let elapsedListeningMs = readListeningTime();
let listeningStartedAt = null;
let storageWarningShown = false;

function makeId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function setStatus(message, kind = "info") {
  statusMessage.textContent = message;
  statusMessage.classList.toggle("status-error", kind === "error");
}

function readListeningTime() {
  try {
    const storedValue = Number(sessionStorage.getItem(listeningStorageKey) || 0);
    return Number.isFinite(storedValue) && storedValue >= 0 ? storedValue : 0;
  } catch {
    setStatus("Listening time could not be restored for this browser session.", "error");
    return 0;
  }
}

function saveListeningTime() {
  const currentTotal = elapsedListeningMs +
    (listeningStartedAt === null ? 0 : performance.now() - listeningStartedAt);
  try {
    sessionStorage.setItem(listeningStorageKey, String(currentTotal));
  } catch {
    if (!storageWarningShown) {
      storageWarningShown = true;
      setStatus("Listening time cannot be saved for this browser session.", "error");
    }
  }
}

function renderListeningTime() {
  const currentTotal = elapsedListeningMs +
    (listeningStartedAt === null ? 0 : performance.now() - listeningStartedAt);
  const totalSeconds = Math.floor(currentTotal / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  listeningTime.textContent = [hours, minutes, seconds]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
  if (listeningStartedAt !== null) {
    saveListeningTime();
  }
}

function startListeningClock() {
  if (listeningStartedAt === null) {
    listeningStartedAt = performance.now();
    renderListeningTime();
  }
}

function stopListeningClock() {
  if (listeningStartedAt !== null) {
    elapsedListeningMs += performance.now() - listeningStartedAt;
    listeningStartedAt = null;
    renderListeningTime();
    saveListeningTime();
  }
}

function getEntryTitle(entry) {
  return entry.type === "station" ? stations[entry.stationId].name : entry.title;
}

function getEntrySubtitle(entry) {
  return entry.type === "station"
    ? "SomaFM · Live radio"
    : `Local audio · ${entry.title.split(".").pop().toUpperCase()} file`;
}

function isValidQueueEntry(entry) {
  if (!entry || typeof entry !== "object" || typeof entry.id !== "string") {
    return false;
  }
  if (entry.type === "station") {
    return typeof entry.stationId === "string" && Boolean(stations[entry.stationId]);
  }
  return entry.type === "track" &&
    typeof entry.trackId === "string" &&
    typeof entry.title === "string";
}

function restoreQueue() {
  try {
    const savedQueue = JSON.parse(localStorage.getItem(queueStorageKey) || "[]");
    if (!Array.isArray(savedQueue)) {
      throw new Error("Saved queue is not a list.");
    }
    queue = savedQueue.filter(isValidQueueEntry);
    if (queue.length !== savedQueue.length) {
      setStatus("Some saved queue entries were invalid and have been skipped.", "error");
    }
    const savedActiveId = localStorage.getItem(activeStorageKey);
    currentEntryId = queue.some((entry) => entry.id === savedActiveId) ? savedActiveId : null;
  } catch {
    queue = [];
    currentEntryId = null;
    setStatus("The saved queue could not be read. You can start a new one.", "error");
  }
}

function persistQueue() {
  try {
    localStorage.setItem(queueStorageKey, JSON.stringify(queue));
    if (currentEntryId) {
      localStorage.setItem(activeStorageKey, currentEntryId);
    } else {
      localStorage.removeItem(activeStorageKey);
    }
  } catch {
    setStatus("Queue changes could not be saved in this browser.", "error");
  }
}

function createQueueAction(action, label, title, entryId) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "queue-action";
  button.dataset.action = action;
  button.dataset.entryId = entryId;
  button.textContent = label;
  button.setAttribute("aria-label", title);
  button.title = title;
  return button;
}

function renderQueue() {
  queueList.replaceChildren();
  queueEmpty.hidden = queue.length > 0;
  queueCount.textContent = `${queue.length} ${queue.length === 1 ? "item" : "items"}`;

  queue.forEach((entry, index) => {
    const item = document.createElement("li");
    item.className = "queue-item";
    if (entry.id === currentEntryId) {
      item.classList.add("queue-item-current");
      item.setAttribute("aria-current", "true");
    }

    const details = document.createElement("div");
    details.className = "queue-item-details";
    const number = document.createElement("span");
    number.className = "queue-number";
    number.textContent = String(index + 1).padStart(2, "0");

    const text = document.createElement("div");
    text.className = "queue-item-text";
    const title = document.createElement("strong");
    title.className = "queue-item-title";
    title.textContent = getEntryTitle(entry);
    const subtitle = document.createElement("span");
    subtitle.className = "queue-item-subtitle";
    subtitle.textContent = entry.type === "station" ? "Live station" : "Local song";
    text.append(title, subtitle);
    details.append(number, text);

    const actions = document.createElement("div");
    actions.className = "queue-actions";
    actions.append(
      createQueueAction("play", "Play", `Play ${getEntryTitle(entry)}`, entry.id),
      createQueueAction("up", "↑", `Move ${getEntryTitle(entry)} up`, entry.id),
      createQueueAction("down", "↓", `Move ${getEntryTitle(entry)} down`, entry.id),
      createQueueAction("remove", "×", `Remove ${getEntryTitle(entry)}`, entry.id),
    );
    actions.children[1].disabled = index === 0;
    actions.children[2].disabled = index === queue.length - 1;
    item.append(details, actions);
    queueList.append(item);
  });
}

function openTrackDatabase() {
  if (!("indexedDB" in window)) {
    return Promise.reject(new Error("This browser does not support local audio storage."));
  }
  if (!databasePromise) {
    databasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(databaseName, 1);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(trackStoreName)) {
          database.createObjectStore(trackStoreName, { keyPath: "id" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        databasePromise = null;
        reject(request.error || new Error("Could not open local audio storage."));
      };
      request.onblocked = () => {
        databasePromise = null;
        reject(new Error("Local audio storage is busy in another tab."));
      };
    });
  }
  return databasePromise;
}

async function saveTrack(trackId, file) {
  const database = await openTrackDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(trackStoreName, "readwrite");
    transaction.objectStore(trackStoreName).put({
      id: trackId,
      title: file.name,
      blob: file,
    });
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

function releaseAudioSource() {
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
  if (activeObjectUrl) {
    URL.revokeObjectURL(activeObjectUrl);
    activeObjectUrl = null;
  }
}

async function playEntry(entry, autoplay = true) {
  const requestId = ++playRequest;
  stopListeningClock();
  releaseAudioSource();
  currentEntryId = entry.id;
  persistQueue();
  renderQueue();
  currentTitle.textContent = getEntryTitle(entry);
  currentSubtitle.textContent = getEntrySubtitle(entry);
  setStatus(`Loading ${getEntryTitle(entry)}…`);

  let source;
  if (entry.type === "station") {
    source = stations[entry.stationId].url;
  } else {
    try {
      const savedTrack = await loadTrack(entry.trackId);
      if (requestId !== playRequest) {
        return;
      }
      if (!savedTrack || !(savedTrack.blob instanceof Blob)) {
        setStatus(`${entry.title} is no longer available in this browser. Remove it and add the file again.`, "error");
        return;
      }
      source = URL.createObjectURL(savedTrack.blob);
      activeObjectUrl = source;
    } catch (error) {
      if (requestId === playRequest) {
        setStatus(error.message, "error");
      }
      return;
    }
  }

  if (requestId !== playRequest) {
    return;
  }
  audio.src = source;
  audio.load();
  if (!autoplay) {
    setStatus(`${getEntryTitle(entry)} is ready. Press play to resume.`);
    return;
  }
  try {
    await audio.play();
  } catch {
    if (requestId === playRequest) {
      setStatus("Playback did not start. Press play in the audio controls to try again.", "error");
    }
  }
}

function playAdjacent(direction) {
  if (queue.length === 0) {
    setStatus("Add a station or song to your queue first.");
    return;
  }
  const currentIndex = queue.findIndex((entry) => entry.id === currentEntryId);
  const nextIndex = currentIndex === -1
    ? (direction > 0 ? 0 : queue.length - 1)
    : currentIndex + direction;
  if (nextIndex < 0 || nextIndex >= queue.length) {
    setStatus(direction > 0 ? "You are at the end of the queue." : "You are at the start of the queue.");
    return;
  }
  void playEntry(queue[nextIndex]);
}

async function addAudioFiles(files) {
  let addedCount = 0;
  let skippedCount = 0;
  let failedCount = 0;

  for (const file of files) {
    const extension = file.name.split(".").pop().toLowerCase();
    if (!supportedExtensions.has(extension)) {
      skippedCount += 1;
      continue;
    }
    const trackId = makeId();
    try {
      await saveTrack(trackId, file);
      queue.push({
        id: makeId(),
        type: "track",
        trackId,
        title: file.name,
      });
      addedCount += 1;
    } catch (error) {
      failedCount += 1;
      setStatus(`Could not add ${file.name}: ${error.message}`, "error");
    }
  }

  if (addedCount > 0) {
    persistQueue();
    renderQueue();
  }
  if (addedCount > 0 || skippedCount > 0 || failedCount > 0) {
    const summary = [
      `${addedCount} audio file${addedCount === 1 ? "" : "s"} added`,
      skippedCount > 0 ? `${skippedCount} unsupported skipped` : null,
      failedCount > 0 ? `${failedCount} could not be saved` : null,
    ].filter(Boolean).join("; ");
    const guidance = skippedCount > 0 ? ". Choose MP3, OGG, or FLAC." : ".";
    setStatus(summary + guidance, skippedCount > 0 || failedCount > 0 ? "error" : "info");
  }
}

function moveQueueItem(entryId, offset) {
  const index = queue.findIndex((entry) => entry.id === entryId);
  const targetIndex = index + offset;
  if (index < 0 || targetIndex < 0 || targetIndex >= queue.length) {
    return;
  }
  const [entry] = queue.splice(index, 1);
  queue.splice(targetIndex, 0, entry);
  persistQueue();
  renderQueue();
}

async function removeQueueItem(entryId) {
  const index = queue.findIndex((entry) => entry.id === entryId);
  if (index < 0) {
    return;
  }
  const [entry] = queue.splice(index, 1);
  if (entry.id === currentEntryId) {
    ++playRequest;
    stopListeningClock();
    releaseAudioSource();
    currentEntryId = null;
    currentTitle.textContent = "Nothing playing";
    currentSubtitle.textContent = "Choose something from your queue.";
  }
  persistQueue();
  renderQueue();
  if (entry.type === "track") {
    try {
      await deleteTrack(entry.trackId);
    } catch (error) {
      setStatus(error.message, "error");
      return;
    }
  }
  setStatus(`${getEntryTitle(entry)} removed from your queue.`);
}

document.querySelectorAll(".add-station").forEach((button) => {
  button.addEventListener("click", () => {
    const stationId = button.dataset.stationId;
    const station = stations[stationId];
    if (!station) {
      setStatus("That station is not available.", "error");
      return;
    }
    queue.push({ id: makeId(), type: "station", stationId });
    persistQueue();
    renderQueue();
    setStatus(`${station.name} added to your queue.`);
  });
});

queueList.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button || !queueList.contains(button)) {
    return;
  }
  const entryId = button.dataset.entryId;
  const entry = queue.find((item) => item.id === entryId);
  switch (button.dataset.action) {
    case "play":
      if (entry) {
        void playEntry(entry);
      }
      break;
    case "up":
      moveQueueItem(entryId, -1);
      break;
    case "down":
      moveQueueItem(entryId, 1);
      break;
    case "remove":
      void removeQueueItem(entryId);
      break;
    default:
      break;
  }
});

fileInput.addEventListener("change", () => {
  const files = Array.from(fileInput.files || []);
  fileInput.value = "";
  if (files.length > 0) {
    void addAudioFiles(files);
  }
});

document.querySelector("#previous-button").addEventListener("click", () => playAdjacent(-1));
document.querySelector("#next-button").addEventListener("click", () => playAdjacent(1));

audio.addEventListener("playing", () => {
  startListeningClock();
  setStatus(`Playing ${currentTitle.textContent}.`);
});
audio.addEventListener("pause", () => {
  stopListeningClock();
  if (audio.hasAttribute("src") && !audio.ended) {
    setStatus("Playback paused.");
  }
});
audio.addEventListener("waiting", () => {
  stopListeningClock();
  setStatus("Buffering audio…");
});
audio.addEventListener("stalled", () => {
  stopListeningClock();
  setStatus("The stream has stalled. Waiting for audio…", "error");
});
audio.addEventListener("ended", () => {
  stopListeningClock();
  const index = queue.findIndex((entry) => entry.id === currentEntryId);
  const nextEntry = queue[index + 1];
  if (nextEntry && nextEntry.type === "track") {
    void playEntry(nextEntry);
  } else {
    setStatus("Track finished. Use Next to continue through your queue.");
  }
});
audio.addEventListener("error", () => {
  stopListeningClock();
  if (audio.error) {
    setStatus("This audio could not be played. Check the stream or try a format supported by your browser.", "error");
  }
});

window.addEventListener("pagehide", saveListeningTime);

restoreQueue();
renderQueue();
if (currentEntryId) {
  const currentEntry = queue.find((entry) => entry.id === currentEntryId);
  void playEntry(currentEntry, false);
}
renderListeningTime();
window.setInterval(renderListeningTime, 1000);
