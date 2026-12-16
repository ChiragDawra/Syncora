const mongoose = require('mongoose');
const { Task, Comment, Team } = require('../models');
const AppError = require('../utils/AppError');
const activity = require('./activity.service');
const notifications = require('./notification.service');
const { teamIdsFor } = require('./team.service');
const cache = require('../utils/cache');
const { removeFiles } = require('../utils/files');
const { parsePagination, buildMeta } = require('../utils/pagination');
const { buildTaskQuery } = require('../utils/buildTaskQuery');

const { trusted } = mongoose;
const ASSIGNEE = { path: 'assignee', select: 'name email avatarUrl' };
const EDITABLE = ['title', 'description', 'priority', 'assignee', 'dueDate', 'labels'];

// Shape a task (document or lean object) for the API: adds isOverdue and counts
function toDto(task, commentCount) {
  const t = typeof task.toJSON === 'function' ? task.toJSON() : { ...task };
  delete t.__v;
  delete t.id;
  t.isOverdue = !!t.dueDate && t.status !== 'done' && new Date(t.dueDate) < new Date();
  t.attachmentCount = (t.attachments || []).length;
  if (commentCount !== undefined) t.commentCount = commentCount;
  return t;
}

async function commentCounts(taskIds) {
  if (!taskIds.length) return new Map();
  const rows = await Comment.aggregate([
    { $match: { task: { $in: taskIds } } },
    { $group: { _id: '$task', count: { $sum: 1 } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), r.count]));
}

// Business rule: the assignee must be a member of the task's team
function assertAssignee(team, assigneeId) {
  if (assigneeId && !team.getRole(assigneeId)) {
    throw new AppError('Assignee is not a member of this team', 400, 'VALIDATION_ERROR', [
      { field: 'assignee', message: 'Pick a member of this team' },
    ]);
  }
}

const invalidate = (task) => cache.invalidateTeam(task.team, task.board);

/**
 * Next task key for a team: $inc on the team's counter is atomic, so two tasks created at
 * the same moment never get the same number. Teams made before keys existed get one here.
 */
async function nextKey(teamId) {
  const team = await Team.findOneAndUpdate({ _id: teamId }, { $inc: { taskCounter: 1 } }, { new: true, projection: 'key name taskCounter' });
  let { key } = team;
  if (!key) {
    key = Team.deriveKey(team.name);
    await Team.updateOne({ _id: teamId }, { $set: { key } });
  }
  return { key: `${key}-${team.taskCounter}`, number: team.taskCounter };
}

// Give keys to tasks created before keys existed (oldest first), e.g. when GitHub is connected
async function ensureKeys(teamId) {
  const missing = await Task.find({ team: teamId, key: trusted({ $exists: false }) }).sort({ createdAt: 1 }).select('_id');
  for (const t of missing) {
    const { key, number } = await nextKey(teamId);
    await Task.updateOne({ _id: t._id }, { $set: { key, number } });
  }
  return missing.length;
}

// Verify before done: a team that turned this on only lets GitHub-proven tasks into Done
function assertCanFinish(team, task) {
  if (!team || !team.github || !team.github.requireVerification) return;
  const v = (task && task.github && task.github.verification) || {};
  if (v.state === 'verified') return;
  const why = v.reason || `No merged pull request with passing checks closes ${task && task.key ? task.key : 'this task'} yet`;
  throw new AppError(`This team only marks a task done after GitHub verifies it. ${why}.`.replace(/\.\.$/, '.'), 409, 'VERIFICATION_REQUIRED', [
    { field: 'status', message: why },
  ]);
}

async function create(board, team, user, body) {
  assertAssignee(team, body.assignee);
  const status = body.status || 'todo';
  if (status === 'done') assertCanFinish(team, null);
  const { key, number } = await nextKey(board.team);
  // new task goes to the end of its column
  const last = await Task.findOne({ board: board._id, status }).sort({ position: -1 }).select('position').lean();

  const task = await Task.create({
    board: board._id,
    team: board.team, // denormalized from the board, never from the client
    title: body.title,
    description: body.description,
    status,
    priority: body.priority,
    assignee: body.assignee || null,
    dueDate: body.dueDate || null,
    labels: body.labels || [],
    position: last ? last.position + 1 : 0,
    createdBy: user._id,
    key,
    number,
  });
  await task.populate([ASSIGNEE, { path: 'createdBy', select: 'name avatarUrl' }]);

  await activity.log({ team: task.team, board: board._id, task: task._id, actor: user._id, action: 'task.created', meta: { title: task.title } });
  if (task.assignee) {
    await notifications.notify({ recipients: [task.assignee._id], type: 'task.assigned', team: task.team, board: task.board, task: task._id, actor: user._id, title: task.title });
  }
  await invalidate(task);
  return toDto(task, 0);
}

async function runList(filter, sort, projection, query, populate) {
  const pg = parsePagination(query);
  // find + count in parallel; lean() for read-only lists
  const [items, total] = await Promise.all([
    Task.find(filter, projection).sort(sort).skip(pg.skip).limit(pg.limit).populate(populate).lean(),
    Task.countDocuments(filter),
  ]);
  const counts = await commentCounts(items.map((t) => t._id));
  return { items: items.map((t) => toDto(t, counts.get(String(t._id)) || 0)), meta: buildMeta(pg, total) };
}

async function listForBoard(board, query, userId) {
  const { filter, sort, projection } = buildTaskQuery(query, { board: board._id }, userId);
  return runList(filter, sort, projection, query, [ASSIGNEE]);
}

// Tasks assigned to me across all my teams
async function listMine(userId, query) {
  const teamIds = await teamIdsFor(userId);
  const base = { assignee: userId, team: trusted({ $in: teamIds }) };
  const { filter, sort, projection } = buildTaskQuery({ sort: 'dueDate', ...query }, base, userId);
  return runList(filter, sort, projection, query, [
    ASSIGNEE,
    { path: 'board', select: 'name color' },
    { path: 'team', select: 'name' },
  ]);
}

async function getOne(task) {
  await task.populate([
    ASSIGNEE,
    { path: 'createdBy', select: 'name avatarUrl' },
    { path: 'board', select: 'name color' },
    { path: 'attachments.uploadedBy', select: 'name' },
  ]);
  const count = await Comment.countDocuments({ task: task._id });
  return toDto(task, count);
}

async function update(task, team, user, changes) {
  if (changes.assignee !== undefined) assertAssignee(team, changes.assignee);
  const changed = [];
  EDITABLE.forEach((key) => {
    if (changes[key] === undefined) return;
    task[key] = key === 'dueDate' || key === 'assignee' ? changes[key] || null : changes[key];
    if (task.isModified(key)) changed.push(key);
  });
  await task.save();

  if (changed.length) {
    await activity.log({ team: task.team, board: task.board, task: task._id, actor: user._id, action: 'task.updated', meta: { title: task.title, fields: changed } });
    if (changed.includes('assignee') && task.assignee) {
      await notifications.notify({ recipients: [task.assignee], type: 'task.assigned', team: task.team, board: task.board, task: task._id, actor: user._id, title: task.title });
    }
    await invalidate(task);
  }
  return getOne(task);
}

/**
 * Move a task to a column and position. `position` is the slot in the target column as the
 * client saw it before the move (the position of the card it is dropped in front of).
 * Omit it to put the task at the end of the column. Columns stay numbered 0..n-1.
 */
async function move(task, user, { status, position }, team = null, opts = {}) {
  const from = task.status;
  if (status === 'done' && from !== 'done') assertCanFinish(team, task);
  const actorId = user ? user._id : null; // null: GitHub moved it and no member has that username
  const extra = opts.meta || {}; // e.g. { via: 'github', pr: 41 }
  const oldPos = task.position;
  const notThis = trusted({ $ne: task._id });

  // 1. close the gap in the source column
  await Task.updateMany(
    { board: task.board, status: from, position: trusted({ $gt: oldPos }), _id: notThis },
    { $inc: { position: -1 } }
  );

  // 2. work out the new slot in the target column
  const count = await Task.countDocuments({ board: task.board, status, _id: notThis });
  let newPos = position === undefined ? count : position;
  if (position !== undefined && status === from && position > oldPos) newPos -= 1; // the gap above closed
  newPos = Math.max(0, Math.min(newPos, count));

  // 3. make room: shift tasks at or after the new slot down by one
  await Task.updateMany(
    { board: task.board, status, position: trusted({ $gte: newPos }), _id: notThis },
    { $inc: { position: 1 } }
  );

  task.status = status;
  task.position = newPos;
  await task.save(); // pre('save') sets or clears completedAt

  if (from !== status) {
    await activity.log({ team: task.team, board: task.board, task: task._id, actor: actorId, action: 'task.moved', meta: { title: task.title, key: task.key, from, to: status, ...extra } });
    if (status === 'done' && actorId) {
      // the person who created the task hears when someone else finishes it
      await notifications.notify({ recipients: [task.createdBy], type: 'task.completed', team: task.team, board: task.board, task: task._id, actor: actorId, title: task.title });
    }
  } else if (oldPos !== newPos) {
    await activity.broadcast({ team: task.team, board: task.board, task: task._id, actor: actorId, type: 'task.reordered', meta: { title: task.title } });
  }
  await invalidate(task);
  return getOne(task);
}

async function remove(task, user, role) {
  // ownership check: members may only delete tasks they created
  if (role === 'member' && !task.createdBy.equals(user._id)) {
    throw new AppError('Only the task creator, an admin or the owner can delete this task', 403, 'FORBIDDEN');
  }
  const fileNames = task.attachments.map((a) => a.fileName);
  await task.deleteOne(); // pre('deleteOne') hook deletes the comments
  await Task.updateMany(
    { board: task.board, status: task.status, position: trusted({ $gt: task.position }) },
    { $inc: { position: -1 } }
  );
  await removeFiles(fileNames);
  await activity.log({ team: task.team, board: task.board, actor: user._id, action: 'task.deleted', meta: { title: task.title, taskId: String(task._id) } });
  await invalidate(task);
  return { deleted: true };
}

module.exports = { create, listForBoard, listMine, getOne, update, move, remove, toDto, nextKey, ensureKeys, assertCanFinish };
