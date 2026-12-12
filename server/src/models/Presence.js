const mongoose = require('mongoose');

const { Schema } = mongoose;

// "Who is looking at this board right now." Each open board page sends a heartbeat every
// 20 s that upserts one document; a viewer counts as present for 45 s after the last one.
// Stored in MongoDB (not in server memory) so it stays right when several API instances run.
const presenceSchema = new Schema({
  board: { type: Schema.Types.ObjectId, ref: 'Board', required: true },
  team: { type: Schema.Types.ObjectId, ref: 'Team', required: true },
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  lastSeen: { type: Date, default: Date.now },
});

// unique compound index: one row per (board, user), so the heartbeat is an upsert
presenceSchema.index({ board: 1, user: 1 }, { unique: true });
// TTL index: MongoDB removes rows two minutes after the last heartbeat (tab closed, laptop asleep)
presenceSchema.index({ lastSeen: 1 }, { expireAfterSeconds: 120 });

module.exports = mongoose.model('Presence', presenceSchema);
