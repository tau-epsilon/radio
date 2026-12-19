import mongoose from "mongoose";

const listeningSessionSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "Account", required: true },
    sessionId: { type: String, required: true, unique: true, trim: true },
    source: { type: String, enum: ["station", "song"], required: true },
    stationId: { type: mongoose.Schema.Types.ObjectId, ref: "Station", default: null },
    title: { type: String, required: true, trim: true },
    totalSeconds: { type: Number, required: true, min: 0, default: 0 },
    startedAt: { type: Date, required: true, default: Date.now },
  },
  { timestamps: true },
);

export default mongoose.model("ListeningSession", listeningSessionSchema);
