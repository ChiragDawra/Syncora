const { trusted } = require('mongoose');
const { Presence } = require('../models');
const activity = require('./activity.service');

const WINDOW_MS = 45 * 1000; // present = heartbeat in the last 45 s (the client beats every 20 s)

// People with a recent heartbeat on this board, oldest viewer first
async function viewers(boardId) {
  const since = new Date(Date.now() - WINDOW_MS);
  const rows = await Presence.find({ board: boardId, lastSeen: trusted({ $gte: since }) })
    .sort({ lastSeen: 1 })
    .populate('user', 'name avatarUrl')
    .lean();
  return rows.filter((r) => r.user).map((r) => ({ ...r.user, lastSeen: r.lastSeen }));
}

// Heartbeat: upsert one row per (board, user). Tell the team only when someone new arrives,
// not on every beat, so the stream stays quiet.
async function heartbeat(board, user) {
  const now = new Date();
  const before = await Presence.findOneAndUpdate(
    { board: board._id, user: user._id },
    { $set: { lastSeen: now, team: board.team } },
    { upsert: true, new: false }
  ).lean();
  const joined = !before || before.lastSeen < new Date(now - WINDOW_MS);
  if (joined) await activity.broadcast({ team: board.team, board: board._id, actor: user._id, type: 'presence.changed', meta: { joined: true } });
  return viewers(board._id);
}

async function leave(board, user) {
  const res = await Presence.deleteOne({ board: board._id, user: user._id });
  if (res.deletedCount) await activity.broadcast({ team: board.team, board: board._id, actor: user._id, type: 'presence.changed', meta: { left: true } });
  return { left: true };
}

module.exports = { viewers, heartbeat, leave, WINDOW_MS };
