import express from "express";
import mongoose from "mongoose";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ListeningSession from "./models/ListeningSession.js";
import Station from "./models/Station.js";
import { seedStations } from "./seed.js";

const app = express();
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distDirectory = path.join(projectRoot, "dist");
const asyncRoute = (handler) => (req, res, next) => {
  Promise.resolve(handler(req, res, next)).catch(next);
};

app.use(express.json({ limit: "32kb" }));

app.get("/api/health", (req, res) => {
  res.json({ status: "ok", database: mongoose.connection.readyState === 1 ? "connected" : "disconnected" });
});

app.get("/api/stations", asyncRoute(async (req, res) => {
  const stations = await Station.find({ active: true })
    .sort({ sortOrder: 1, name: 1 })
    .select("name slug provider genre description streamUrl")
    .lean();
  res.json(stations.map(({ _id, ...station }) => ({ ...station, id: _id.toString() })));
}));

app.post("/api/listening-sessions", asyncRoute(async (req, res) => {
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

  let normalizedStationId = null;
  if (source === "station") {
    if (!mongoose.Types.ObjectId.isValid(stationId)) {
      return res.status(400).json({ error: "A valid station is required for radio listening sessions." });
    }
    const station = await Station.findOne({ _id: stationId, active: true }).select("_id");
    if (!station) {
      return res.status(404).json({ error: "Station not found." });
    }
    normalizedStationId = station._id;
  }

  const session = await ListeningSession.findOneAndUpdate(
    { sessionId },
    {
      $set: {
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

app.get("/api/stats", asyncRoute(async (req, res) => {
  const [summary = { totalSeconds: 0, sessionCount: 0 }] = await ListeningSession.aggregate([
    { $group: { _id: null, totalSeconds: { $sum: "$totalSeconds" }, sessionCount: { $sum: 1 } } },
  ]);
  const stationTotals = await ListeningSession.aggregate([
    { $match: { source: "station", stationId: { $ne: null } } },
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
    { $match: { source: "song" } },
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
  const recentSessions = await ListeningSession.find()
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
  app.listen(port, "127.0.0.1", () => {
    console.log(`Radio API listening on http://127.0.0.1:${port}`);
  });
}

start().catch(async (error) => {
  console.error("Could not start the Radio API. Confirm MongoDB is running and MONGODB_URI is correct.", error);
  await mongoose.disconnect();
  process.exitCode = 1;
});
