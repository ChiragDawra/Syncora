const mongoose = require('mongoose');

const { Schema } = mongoose;

const TYPES = ['task.assigned', 'comment.added', 'comment.mention', 'task.completed'];

// One document per person to notify. Referenced (not embedded in User) because the list
// grows without a bound and is read page by page.
const notificationSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true }, // who receives it
  team: { type: Schema.Types.ObjectId, ref: 'Team', required: true },
  board: { type: Schema.Types.ObjectId, ref: 'Board' },
  task: { type: Schema.Types.ObjectId, ref: 'Task' },
  actor: { type: Schema.Types.ObjectId, ref: 'User', required: true }, // who caused it
  type: { type: String, enum: TYPES, required: true },
  title: { type: String, default: '' }, // task title at the time
  excerpt: { type: String, default: '' }, // start of the comment, if any
  read: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now },
});

// compound index (ESR): equality (user, read) then sort (createdAt) -> "my unread, newest first"
notificationSchema.index({ user: 1, read: 1, createdAt: -1 });
// TTL index: notifications disappear 60 days after they were created
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 60 });

notificationSchema.statics.TYPES = TYPES;

module.exports = mongoose.model('Notification', notificationSchema);
