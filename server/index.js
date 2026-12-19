import express from "express";
import mongoose from "mongoose";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Account from "./models/Account.js";
import LoginSession from "./models/LoginSession.js";
import ListeningSession from "./models/ListeningSession.js";
import Station from "./models/Station.js";
import { hashPassword, hashSessionToken, verifyPassword } from "./auth.js";
import { seedStations } from "./seed.js";

const app = express();
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distDirectory = path.join(projectRoot, "dist");
const asyncRoute = (handler) => (req, res, next) => {
  Promise.resolve(handler(req, res, next)).catch(next);
};
const sessionCookieName = "radio_session";
const sessionLifetimeMs = 7 * 24 * 60 * 60 * 1000;
const sessionCookieOptions = {
  httpOnly: true,
  sameSite: "lax",
  secure: process.env.NODE_ENV === "production",
  path: "/",
};

function getSessionToken(req) {
  const cookies = req.get("cookie")?.split(";") || [];
  for (const cookie of cookies) {
    const separator = cookie.indexOf("=");
    if (separator < 0 || cookie.slice(0, separator).trim() !== sessionCookieName) continue;
    const token = cookie.slice(separator + 1).trim();
    return /^[A-Za-z0-9_-]{40,60}$/.test(token) ? token : null;
  }
  return null;
}

async function loadAccount(req) {
  const token = getSessionToken(req);
  if (!token) return null;
  const session = await LoginSession.findOne({
    tokenHash: hashSessionToken(token),
    expiresAt: { $gt: new Date() },
  }).select("accountId");
  if (!session) return null;
  const account = await Account.findOne({ _id: session.accountId, status: "active" })
    .select("email role");
  if (!account) {
    await LoginSession.deleteOne({ _id: session._id });
    return null;
  }
  return account;
}

const optionalAuth = asyncRoute(async (req, res, next) => {
  req.account = await loadAccount(req);
  next();
});

function requireAuth(req, res, next) {
  if (!req.account) return res.status(401).json({ error: "Sign in to use this feature." });
  next();
}

function requireAdmin(req, res, next) {
  if (req.account?.role !== "admin") {
    return res.status(403).json({ error: "Administrator access is required." });
  }
  next();
}

function accountResponse(account) {
  return {
    id: account._id.toString(),
    email: account.email,
    role: account.role,
  };
}

async function provisionAdmin() {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email && !password) return;
  if (!email) {
    throw new Error("Set ADMIN_EMAIL to provision the administrator account.");
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("ADMIN_EMAIL must be a valid email address.");
  }
  if (!password) {
    console.warn("ADMIN_PASSWORD is unset. No administrator was provisioned; set it to enable account approvals.");
    return;
  }
  if (password.length < 12 || password.length > 128) {
    throw new Error("ADMIN_PASSWORD must be 12–128 characters long.");
  }

  const existing = await Account.findOne({ email }).select("role status");
  if (existing) {
    if (existing.role !== "admin" || existing.status !== "active") {
      throw new Error("The configured administrator email already belongs to a non-administrator account.");
    }
    return;
  }
  await Account.create({
    email,
    passwordHash: await hashPassword(password),
    role: "admin",
    status: "active",
  });
}

function normalizeMusicText(value) {
  return value
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

async function sendLrclibLyrics(res, track) {
  const lookupUrl = new URL("https://lrclib.net/api/get");
  lookupUrl.searchParams.set("track_name", track.trackName);
  lookupUrl.searchParams.set("artist_name", track.artistName);
  if (track.albumName) lookupUrl.searchParams.set("album_name", track.albumName);
  if (track.duration) lookupUrl.searchParams.set("duration", String(track.duration));

  let response;
  try {
    response = await fetch(lookupUrl, {
      headers: {
        Accept: "application/json",
        "User-Agent": "Radio App/0.2.0 (https://github.com/tau-epsilon/radio)",
      },
      signal: AbortSignal.timeout(8000),
    });
  } catch (error) {
    console.error("LRCLIB lyrics lookup request failed.", error);
    return res.status(502).json({ error: "The lyrics service is unavailable." });
  }

  if (response.status === 404) {
    return res.json({ found: false, trackName: track.trackName, artistName: track.artistName });
  }
  if (response.status === 429 || response.status === 503) {
    const retryAfter = response.headers.get("retry-after");
    if (retryAfter) res.set("Retry-After", retryAfter);
    return res.status(response.status).json({
      error: response.status === 429
        ? "LRCLIB is rate limiting lyrics lookups. Try again later."
        : "LRCLIB is temporarily unavailable. Try again later.",
    });
  }
  if (!response.ok) {
    console.error(`LRCLIB lyrics lookup returned HTTP ${response.status}.`);
    return res.status(502).json({ error: "The lyrics service returned an error." });
  }

  let data;
  try {
    data = await response.json();
  } catch (error) {
    console.error("LRCLIB lyrics lookup returned invalid JSON.", error);
    return res.status(502).json({ error: "The lyrics service returned an invalid response." });
  }
  if (
    !data ||
    typeof data !== "object" ||
    typeof data.instrumental !== "boolean" ||
    (data.plainLyrics !== null && typeof data.plainLyrics !== "string") ||
    (data.syncedLyrics !== null && typeof data.syncedLyrics !== "string")
  ) {
    return res.status(502).json({ error: "The lyrics service returned an unexpected response." });
  }

  return res.json({
    found: true,
    trackName: typeof data.trackName === "string" ? data.trackName : track.trackName,
    artistName: typeof data.artistName === "string" ? data.artistName : track.artistName,
    instrumental: data.instrumental,
    plainLyrics: data.plainLyrics,
    syncedLyrics: data.syncedLyrics,
  });
}

app.use(express.json({ limit: "32kb" }));

app.get("/api/health", (req, res) => {
  res.json({ status: "ok", database: mongoose.connection.readyState === 1 ? "connected" : "disconnected" });
});

app.get("/api/auth/me", optionalAuth, (req, res) => {
  res.json({ account: req.account ? accountResponse(req.account) : null });
});

app.post("/api/auth/register", asyncRoute(async (req, res) => {
  const body = req.body && typeof req.body === "object" && !Array.isArray(req.body)
    ? req.body
    : {};
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = body.password;
  if (
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    email.length > 254 ||
    typeof password !== "string" ||
    password.length < 12 ||
    password.length > 128
  ) {
    return res.status(400).json({ error: "Enter a valid email address and a password of 12–128 characters." });
  }

  try {
    await Account.create({
      email,
      passwordHash: await hashPassword(password),
      role: "user",
      status: "pending",
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ error: "An account with that email address already exists." });
    }
    throw error;
  }
  res.status(202).json({ message: "Registration received. An administrator must approve your account before you can sign in." });
}));

app.post("/api/auth/login", asyncRoute(async (req, res) => {
  const body = req.body && typeof req.body === "object" && !Array.isArray(req.body)
    ? req.body
    : {};
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" && body.password.length <= 128
    ? body.password
    : "";
  if (!email || !password) {
    return res.status(400).json({ error: "Enter your email address and password." });
  }

  const account = await Account.findOne({ email }).select("+passwordHash");
  if (!account || !(await verifyPassword(password, account.passwordHash))) {
    return res.status(401).json({ error: "Email or password is incorrect." });
  }
  if (account.status !== "active") {
    return res.status(403).json({ error: "Your registration is awaiting administrator approval." });
  }

  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + sessionLifetimeMs);
  await LoginSession.create({
    accountId: account._id,
    tokenHash: hashSessionToken(token),
    expiresAt,
  });
  res.cookie(sessionCookieName, token, {
    ...sessionCookieOptions,
    maxAge: sessionLifetimeMs,
  });
  res.json({ account: accountResponse(account) });
}));

app.post("/api/auth/logout", asyncRoute(async (req, res) => {
  const token = getSessionToken(req);
  if (token) await LoginSession.deleteOne({ tokenHash: hashSessionToken(token) });
  res.clearCookie(sessionCookieName, sessionCookieOptions);
  res.json({ account: null });
}));

app.get("/api/admin/pending-accounts", optionalAuth, requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  const accounts = await Account.find({ status: "pending", role: "user" })
    .sort({ createdAt: 1 })
    .limit(200)
    .select("email createdAt")
    .lean();
  res.json(accounts.map(({ _id, ...account }) => ({ ...account, id: _id.toString() })));
}));

app.post("/api/admin/accounts/:accountId/approve", optionalAuth, requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.accountId)) {
    return res.status(400).json({ error: "Invalid account identifier." });
  }
  const account = await Account.findOneAndUpdate(
    { _id: req.params.accountId, status: "pending", role: "user" },
    { $set: { status: "active" } },
    { returnDocument: "after" },
  ).select("email role");
  if (!account) return res.status(404).json({ error: "Pending account not found." });
  res.json({ account: accountResponse(account) });
}));

app.get("/api/stations", optionalAuth, asyncRoute(async (req, res) => {
  const ownerFilter = req.account
    ? { $or: [{ shared: true }, { ownerId: req.account._id }] }
    : { shared: true };
  const stations = await Station.find({ active: true, ...ownerFilter })
    .sort({ sortOrder: 1, name: 1 })
    .select("name slug provider genre description streamUrl")
    .lean();
  res.json(stations.map(({ _id, ...station }) => ({ ...station, id: _id.toString() })));
}));

app.post("/api/stations", optionalAuth, requireAuth, asyncRoute(async (req, res) => {
  const body = req.body && typeof req.body === "object" && !Array.isArray(req.body)
    ? req.body
    : {};
  const { name, streamUrl } = body;
  const provider = typeof body.provider === "string" && body.provider.trim()
    ? body.provider.trim()
    : "Custom";
  const genre = typeof body.genre === "string" && body.genre.trim()
    ? body.genre.trim()
    : "Custom station";
  const description = typeof body.description === "string" && body.description.trim()
    ? body.description.trim()
    : `${provider} live stream.`;

  if (
    (body.provider !== undefined && typeof body.provider !== "string") ||
    (body.genre !== undefined && typeof body.genre !== "string") ||
    (body.description !== undefined && typeof body.description !== "string") ||
    typeof name !== "string" ||
    name.trim().length < 2 ||
    name.trim().length > 80 ||
    typeof streamUrl !== "string" ||
    streamUrl.trim().length > 2048 ||
    provider.length > 80 ||
    genre.length > 80 ||
    description.length > 240
  ) {
    return res.status(400).json({ error: "Provide a station name, a stream URL, and valid station details." });
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(streamUrl.trim());
  } catch {
    return res.status(400).json({ error: "Enter a valid HTTPS stream URL." });
  }
  if (parsedUrl.protocol !== "https:" || parsedUrl.username || parsedUrl.password) {
    return res.status(400).json({ error: "Custom station streams must use HTTPS and cannot include credentials." });
  }

  const slugBase = name.trim()
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40) || "custom-station";
  const slug = `${slugBase}-${req.account._id.toString()}`;

  try {
    const station = await Station.create({
      ownerId: req.account._id,
      name: name.trim(),
      slug,
      provider,
      genre,
      description,
      streamUrl: parsedUrl.toString(),
      sortOrder: await Station.countDocuments(),
    });
    const { _id, ...stationData } = station.toObject();
    return res.status(201).json({ ...stationData, id: _id.toString() });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ error: "A station with that name already exists. Choose a different name." });
    }
    throw error;
  }
}));

app.get("/api/music-artwork", asyncRoute(async (req, res) => {
  const title = typeof req.query.title === "string" ? req.query.title.trim() : "";
  if (!title || title.length > 200) {
    return res.status(400).json({ error: "Provide a song title up to 200 characters long." });
  }

  const searchUrl = new URL("https://itunes.apple.com/search");
  searchUrl.searchParams.set("term", title);
  searchUrl.searchParams.set("entity", "song");
  searchUrl.searchParams.set("limit", "5");

  let response;
  try {
    response = await fetch(searchUrl, { signal: AbortSignal.timeout(6000) });
  } catch (error) {
    console.error("iTunes artwork lookup request failed.", error);
    return res.status(502).json({ error: "The music artwork service is unavailable." });
  }
  if (!response.ok) {
    console.error(`iTunes artwork lookup returned HTTP ${response.status}.`);
    return res.status(502).json({ error: "The music artwork service returned an error." });
  }

  let data;
  try {
    data = await response.json();
  } catch (error) {
    console.error("iTunes artwork lookup returned invalid JSON.", error);
    return res.status(502).json({ error: "The music artwork service returned an invalid response." });
  }
  if (!Array.isArray(data.results)) {
    return res.status(502).json({ error: "The music artwork service returned an unexpected response." });
  }

  const results = data.results.filter((item) => {
    if (!item || typeof item !== "object" || typeof item.artworkUrl100 !== "string") return false;
    try {
      const artworkUrl = new URL(item.artworkUrl100);
      return typeof item.trackName === "string" &&
        artworkUrl.protocol === "https:" &&
        (artworkUrl.hostname === "mzstatic.com" || artworkUrl.hostname.endsWith(".mzstatic.com"));
    } catch {
      return false;
    }
  });
  const normalizedTitle = normalizeMusicText(title);
  const exactMatch = results.find((item) => normalizeMusicText(item.trackName) === normalizedTitle);
  const titleWords = new Set(normalizedTitle.split(/\s+/).filter(Boolean));
  const similarMatch = results
    .map((item) => {
      const candidateWords = new Set(
        normalizeMusicText(`${item.trackName} ${item.artistName || ""}`).split(/\s+/).filter(Boolean),
      );
      const matchingWords = [...titleWords].filter((word) => candidateWords.has(word)).length;
      return { item, score: titleWords.size === 0 ? 0 : matchingWords / titleWords.size };
    })
    .filter((candidate) => candidate.score >= 0.5)
    .sort((left, right) => right.score - left.score)[0]?.item;
  const result = exactMatch || similarMatch;
  if (!result) {
    return res.json({ trackTitle: null, artistName: null, artworkUrl: null });
  }

  res.json({
    trackTitle: typeof result.trackName === "string" ? result.trackName : null,
    artistName: typeof result.artistName === "string" ? result.artistName : null,
    albumName: typeof result.collectionName === "string" ? result.collectionName : null,
    duration: Number.isFinite(result.trackTimeMillis) && result.trackTimeMillis > 0
      ? Math.round(result.trackTimeMillis / 1000)
      : null,
    artworkUrl: result.artworkUrl100,
  });
}));

app.get("/api/music-lyrics", asyncRoute(async (req, res) => {
  const trackName = typeof req.query.trackName === "string" ? req.query.trackName.trim() : "";
  const artistName = typeof req.query.artistName === "string" ? req.query.artistName.trim() : "";
  const albumName = typeof req.query.albumName === "string" ? req.query.albumName.trim() : "";
  const rawDuration = typeof req.query.duration === "string" ? Number(req.query.duration) : null;

  if (
    !trackName ||
    trackName.length > 200 ||
    !artistName ||
    artistName.length > 160 ||
    albumName.length > 200 ||
    (rawDuration !== null && (!Number.isFinite(rawDuration) || rawDuration < 1 || rawDuration > 3600))
  ) {
    return res.status(400).json({ error: "Provide a track title and artist, with valid optional album and duration details." });
  }

  return sendLrclibLyrics(res, {
    trackName,
    artistName,
    albumName,
    duration: rawDuration === null ? null : Math.round(rawDuration),
  });
}));

app.get("/api/public-domain-lyrics", asyncRoute(async (req, res) => {
  return sendLrclibLyrics(res, {
    trackName: "Auld Lang Syne",
    artistName: "Traditional",
    albumName: "Last Night of the Proms 2006",
    duration: 54,
  });
}));

app.post("/api/listening-sessions", optionalAuth, requireAuth, asyncRoute(async (req, res) => {
  const { sessionId, source, stationId, title, totalSeconds } = req.body;
  if (
    typeof sessionId !== "string" ||
    sessionId.length < 1 ||
    sessionId.length > 128 ||
    !["station", "song"].includes(source) ||
    typeof title !== "string" ||
    title.trim().length < 1 ||
    title.length > 200 ||
    !Number.isSafeInteger(totalSeconds) ||
    totalSeconds < 0 ||
    totalSeconds > 31_536_000
  ) {
    return res.status(400).json({ error: "Invalid listening session data." });
  }
  if (!sessionId.startsWith(`${req.account._id.toString()}:`)) {
    return res.status(400).json({ error: "The listening session does not belong to this account." });
  }

  let normalizedStationId = null;
  if (source === "station") {
    if (!mongoose.Types.ObjectId.isValid(stationId)) {
      return res.status(400).json({ error: "A valid station is required for radio listening sessions." });
    }
    const station = await Station.findOne({
      _id: stationId,
      active: true,
      $or: [{ shared: true }, { ownerId: req.account._id }],
    }).select("_id");
    if (!station) {
      return res.status(404).json({ error: "Station not found." });
    }
    normalizedStationId = station._id;
  }

  const session = await ListeningSession.findOneAndUpdate(
    { sessionId, userId: req.account._id },
    {
      $set: {
        userId: req.account._id,
        source,
        stationId: normalizedStationId,
        title: title.trim(),
      },
      $setOnInsert: { startedAt: new Date() },
      $max: { totalSeconds },
    },
    { returnDocument: "after", upsert: true, runValidators: true, setDefaultsOnInsert: true },
  );
  res.status(200).json({ sessionId: session.sessionId, totalSeconds: session.totalSeconds });
}));

app.get("/api/stats", optionalAuth, requireAuth, asyncRoute(async (req, res) => {
  const [summary = { totalSeconds: 0, sessionCount: 0 }] = await ListeningSession.aggregate([
    { $match: { userId: req.account._id } },
    { $group: { _id: null, totalSeconds: { $sum: "$totalSeconds" }, sessionCount: { $sum: 1 } } },
  ]);
  const stationTotals = await ListeningSession.aggregate([
    { $match: { userId: req.account._id, source: "station", stationId: { $ne: null } } },
    {
      $group: {
        _id: "$stationId",
        title: { $first: "$title" },
        totalSeconds: { $sum: "$totalSeconds" },
        sessions: { $sum: 1 },
      },
    },
    { $sort: { totalSeconds: -1, title: 1 } },
    {
      $lookup: {
        from: "stations",
        localField: "_id",
        foreignField: "_id",
        as: "station",
      },
    },
    { $unwind: { path: "$station", preserveNullAndEmptyArrays: true } },
    { $project: { _id: 0, id: "$_id", name: { $ifNull: ["$station.name", "$title"] }, totalSeconds: 1, sessions: 1 } },
  ]);
  const songTotals = await ListeningSession.aggregate([
    { $match: { userId: req.account._id, source: "song" } },
    {
      $group: {
        _id: "$title",
        totalSeconds: { $sum: "$totalSeconds" },
        sessions: { $sum: 1 },
      },
    },
    { $sort: { totalSeconds: -1, _id: 1 } },
    { $limit: 10 },
    { $project: { _id: 0, title: "$_id", totalSeconds: 1, sessions: 1 } },
  ]);
  const recentSessions = await ListeningSession.find({ userId: req.account._id })
    .sort({ updatedAt: -1 })
    .limit(10)
    .populate("stationId", "name")
    .select("source title totalSeconds stationId updatedAt")
    .lean();

  res.json({
    totalSeconds: summary.totalSeconds,
    sessionCount: summary.sessionCount,
    stations: stationTotals,
    songs: songTotals,
    recentSessions: recentSessions.map((session) => ({
      source: session.source,
      title: session.title,
      totalSeconds: session.totalSeconds,
      stationName: session.stationId?.name || null,
      updatedAt: session.updatedAt,
    })),
  });
}));

app.use("/api", (req, res) => {
  res.status(404).json({ error: "API route not found." });
});

app.use(express.static(distDirectory));
app.get("*", (req, res, next) => {
  if (req.path.startsWith("/api/")) {
    return next();
  }
  res.sendFile(path.join(distDirectory, "index.html"), (error) => {
    if (error) next();
  });
});

app.use((error, req, res, next) => {
  console.error(error);
  if (res.headersSent) {
    return next(error);
  }
  res.status(500).json({ error: "The server could not complete the request." });
});

async function start() {
  const mongoUri = process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/radio_app";
  const port = Number(process.env.API_PORT || 3001);
  await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 10_000 });
  await seedStations();
  await provisionAdmin();
  app.listen(port, "0.0.0.0", () => {
    console.log(`Radio API listening on http://0.0.0.0:${port}`);
  });
}

start().catch(async (error) => {
  console.error("Could not start the Radio API. Confirm MongoDB is running and MONGODB_URI is correct.", error);
  await mongoose.disconnect();
  process.exitCode = 1;
});
