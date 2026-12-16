const mongoose = require('mongoose');

const { Schema } = mongoose;

const STATUSES = ['todo', 'in_progress', 'done'];
const PRIORITIES = ['low', 'medium', 'high', 'urgent'];

// Embedded: attachments are bounded (max 20) and only meaningful with their task
const attachmentSchema = new Schema({
  originalName: { type: String, required: true },
  fileName: { type: String, required: true }, // stored relative path "<yyyy>/<mm>/<uuid><ext>"
  url: { type: String, required: true },
  mimeType: { type: String, required: true },
  size: { type: Number, required: true }, // bytes
  uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  uploadedAt: { type: Date, default: Date.now },
});

// Embedded: GitHub evidence for a task (a pull request or a commit that names its key)
const githubLinkSchema = new Schema(
  {
    type: { type: String, enum: ['pr', 'commit'], required: true },
    number: { type: Number }, // PR number
    sha: { type: String }, // commit sha
    headSha: { type: String }, // PR head commit: its CI checks decide verification
    url: { type: String, default: '' },
    title: { type: String, default: '', maxlength: 200 },
    author: { type: String, default: '', lowercase: true }, // GitHub login
    state: { type: String, default: '' }, // open | closed (PR)
    merged: { type: Boolean, default: false },
    mergedAt: { type: Date, default: null },
    closes: { type: Boolean, default: false }, // "closes SYN-12" (vs. a plain mention)
    branch: { type: String, default: '' },
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const taskSchema = new Schema(
  {
    board: { type: Schema.Types.ObjectId, ref: 'Board', required: true },
    team: { type: Schema.Types.ObjectId, ref: 'Team', required: true }, // denormalized for access checks + aggregation
    title: { type: String, required: [true, 'Title is required'], trim: true, minlength: 3, maxlength: 120 },
    description: { type: String, trim: true, maxlength: 2000, default: '' },
    status: { type: String, enum: STATUSES, default: 'todo' },
    priority: { type: String, enum: PRIORITIES, default: 'medium' },
    priorityRank: { type: Number, default: 1, select: true }, // 0 low .. 3 urgent, so "sort by priority" is numeric
    assignee: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    dueDate: { type: Date, default: null },
    labels: { type: [String], validate: [(a) => a.length <= 10, 'At most 10 labels'], default: [] },
    position: { type: Number, default: 0 }, // order inside a status column
    attachments: { type: [attachmentSchema], validate: [(a) => a.length <= 20, 'At most 20 attachments'] },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    completedAt: { type: Date, default: null },
    key: { type: String, default: undefined }, // "SYN-12": team key + number, set on create
    number: { type: Number, default: undefined },
    startedAt: { type: Date, default: null }, // first time it reached In progress (contribution stats)
    github: {
      links: { type: [githubLinkSchema], validate: [(a) => a.length <= 30, 'At most 30 GitHub links'], default: [] },
      verification: {
        state: { type: String, enum: ['pending', 'verified', 'failed'], default: null },
        reason: { type: String, default: '' },
        checkedAt: { type: Date, default: null },
        pr: { type: Number, default: null }, // the PR that proved it
        sha: { type: String, default: '' }, // the commit whose checks were read
      },
    },
  },
  { timestamps: true, toJSON: { virtuals: true }, toObject: { virtuals: true } }
);

// compound index (ESR rule): equality (board, status) then sort (position) -> board columns
taskSchema.index({ board: 1, status: 1, position: 1 });
// compound index: "my tasks", workload, due soon
taskSchema.index({ assignee: 1, status: 1, dueDate: 1 });
// team dashboard: due in the next 7 days, overdue
taskSchema.index({ team: 1, dueDate: 1 });
// webhook lookup: "closes SYN-12" -> one task; partial so old tasks without a key are skipped
taskSchema.index({ team: 1, key: 1 }, { unique: true, partialFilterExpression: { key: { $type: 'string' } } });
// check_run webhook: find tasks whose PR head commit just finished CI
taskSchema.index({ team: 1, 'github.links.headSha': 1 });
// default list sort
taskSchema.index({ board: 1, createdAt: -1 });
// text index for ?q= search; title matches weigh 5x more than description matches
taskSchema.index({ title: 'text', description: 'text' }, { weights: { title: 5, description: 1 }, name: 'task_text' });

// Virtual: computed on read, never stored
taskSchema.virtual('isOverdue').get(function isOverdue() {
  return !!this.dueDate && this.status !== 'done' && this.dueDate < new Date();
});

// Keep priorityRank in sync with priority (runs on create, save and insertMany)
taskSchema.pre('validate', function syncPriorityRank() {
  this.priorityRank = Math.max(0, PRIORITIES.indexOf(this.priority));
});

// Mongoose middleware: keep completedAt in sync with status
taskSchema.pre('save', function syncCompletedAt() {
  if (this.isModified('status')) this.completedAt = this.status === 'done' ? new Date() : null;
  if (this.isModified('status') && this.status === 'in_progress' && !this.startedAt) this.startedAt = new Date();
});

// Cascade (document middleware): deleting a task deletes its comments
taskSchema.pre('deleteOne', { document: true, query: false }, async function cascadeComments() {
  await mongoose.model('Comment').deleteMany({ task: this._id });
});

taskSchema.statics.STATUSES = STATUSES;
taskSchema.statics.PRIORITIES = PRIORITIES;

module.exports = mongoose.model('Task', taskSchema);
