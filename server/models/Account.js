import mongoose from "mongoose";

const accountSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ["admin", "user"], required: true, default: "user" },
    status: { type: String, enum: ["pending", "active"], required: true, default: "pending" },
  },
  { timestamps: true },
);

export default mongoose.model("Account", accountSchema);
