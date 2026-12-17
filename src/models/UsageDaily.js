const mongoose = require("mongoose");

/**
 * One document per IST calendar day holding metered usage per billable model.
 * items: { [safeKey]: { model, kind, calls, inputUnits, outputUnits } }
 * Units are tokens (llm/embedding), characters (tts) or audio seconds (stt).
 */
const usageDailySchema = new mongoose.Schema(
  {
    date: { type: String, required: true, unique: true }, // YYYY-MM-DD (Asia/Kolkata)
    items: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: true, minimize: false }
);

module.exports =
  mongoose.models.UsageDaily || mongoose.model("UsageDaily", usageDailySchema);
