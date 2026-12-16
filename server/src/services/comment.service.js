const { Comment } = require('../models');
const AppError = require('../utils/AppError');
const activity = require('./activity.service');
const notifications = require('./notification.service');
const { findMentions } = require('../utils/mentions');
const { parsePagination, buildMeta } = require('../utils/pagination');

const AUTHOR = { path: 'author', select: 'name avatarUrl' };

async function list(task, query) {
  const pg = parsePagination(query);
  const filter = { task: task._id };
  const [items, total] = await Promise.all([
    Comment.find(filter).sort({ createdAt: -1 }).skip(pg.skip).limit(pg.limit).populate(AUTHOR).lean(),
    Comment.countDocuments(filter),
  ]);
  return { items, meta: buildMeta(pg, total) };
}

async function create(task, team, user, text) {
  const comment = await Comment.create({ task: task._id, team: task.team, author: user._id, text });
  await comment.populate(AUTHOR);
  await activity.log({
    team: task.team,
    board: task.board,
    task: task._id,
    actor: user._id,
    action: 'comment.added',
    meta: { title: task.title, excerpt: text.slice(0, 80) },
  });

  // Notifications: @mentioned members get "mentioned you"; the assignee and the creator get
  // "commented on". Each person gets one notification, the mention wins.
  await team.populate('members.user', 'name');
  const mentioned = findMentions(text, team.members);
  const shared = { team: task.team, board: task.board, task: task._id, actor: user._id, title: task.title, excerpt: text.slice(0, 140) };
  await notifications.notify({ ...shared, recipients: mentioned, type: 'comment.mention' });
  const watchers = [task.assignee, task.createdBy].filter(Boolean).map(String).filter((id) => !mentioned.includes(id));
  await notifications.notify({ ...shared, recipients: watchers, type: 'comment.added' });
  return comment;
}

async function update(comment, user, text) {
  // ownership check: only the author edits
  if (!comment.author.equals(user._id)) throw new AppError('You can only edit your own comments', 403, 'FORBIDDEN');
  comment.text = text;
  comment.edited = true;
  await comment.save();
  await comment.populate(AUTHOR);
  await activity.broadcast({ team: comment.team, task: comment.task, actor: user._id, type: 'comment.updated', meta: { commentId: String(comment._id) } });
  return comment;
}

async function remove(comment, user, role) {
  if (role === 'member' && !comment.author.equals(user._id)) {
    throw new AppError('Only the author, an admin or the owner can delete this comment', 403, 'FORBIDDEN');
  }
  await comment.deleteOne();
  await activity.broadcast({ team: comment.team, task: comment.task, actor: user._id, type: 'comment.deleted', meta: { commentId: String(comment._id) } });
  return { deleted: true };
}

module.exports = { list, create, update, remove };
