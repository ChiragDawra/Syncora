const mongoose = require('mongoose');

const { Schema } = mongoose;

const TEAM_ROLES = ['owner', 'admin', 'member'];

// Embedded sub-document: members are small, bounded and always read with the team
const memberSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    role: { type: String, enum: TEAM_ROLES, default: 'member' },
    joinedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

// A GitHub invite (unit 7): the team adds @login before that person has an account; they join
// automatically the first time they sign in with that GitHub account
const inviteSchema = new Schema(
  {
    login: { type: String, required: true, lowercase: true, trim: true, match: [/^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){0,38}$/, 'Not a GitHub username'] },
    role: { type: String, enum: ['member', 'admin'], default: 'member' },
    invitedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const teamSchema = new Schema(
  {
    name: { type: String, required: [true, 'Team name is required'], trim: true, minlength: 2, maxlength: 60 },
    description: { type: String, trim: true, maxlength: 500, default: '' },
    owner: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    members: {
      type: [memberSchema],
      validate: [(arr) => arr.length <= 50, 'A team can have at most 50 members'],
    },
    githubInvites: {
      type: [inviteSchema],
      default: [],
      validate: [(arr) => arr.length <= 50, 'A team can have at most 50 pending invites'],
    },
    // Task keys: every task gets "<key>-<n>" (SYN-12), so a commit or PR can name it
    key: { type: String, uppercase: true, trim: true, match: [/^[A-Z][A-Z0-9]{1,5}$/, 'Key is 2-6 letters or digits'] },
    taskCounter: { type: Number, default: 0 }, // last number handed out, raised atomically with $inc
    // Connected GitHub repository (unit 8: webhooks)
    github: {
      repo: { type: String, trim: true, lowercase: true, default: '' }, // "owner/name"
      secret: { type: String, select: false }, // webhook signing secret, never sent after it is created
      requireVerification: { type: Boolean, default: false }, // Done only after GitHub proves it
      connectedAt: { type: Date, default: null },
    },
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      transform: (_doc, ret) => {
        if (ret.github) delete ret.github.secret; // belt and braces: select:false already hides it
        return ret;
      },
    },
    toObject: { virtuals: true },
  }
);

// Turn a team name into a short key: "Syncora Core" -> "SYN"
function deriveKey(name) {
  const letters = String(name || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const key = /^[A-Z]/.test(letters) ? letters.slice(0, 3) : `T${letters}`.slice(0, 3);
  return key.length >= 2 ? key : 'TSK';
}

// Mongoose middleware: new teams get a key before they are first saved
teamSchema.pre('validate', function setKey() {
  if (!this.key) this.key = deriveKey(this.name);
});

// multikey index: "teams I belong to"
teamSchema.index({ 'members.user': 1 });
teamSchema.index({ owner: 1 });
teamSchema.index({ 'githubInvites.login': 1 }); // multikey: find a person's invites when they sign in with GitHub

// Instance method: my role in this team, or null if not a member
teamSchema.methods.getRole = function getRole(userId) {
  const m = this.members.find((x) => x.user && (x.user._id || x.user).equals(userId));
  return m ? m.role : null;
};

// Static method: teams a user belongs to, most recently updated first
teamSchema.statics.forUser = function forUser(userId) {
  return this.find({ 'members.user': userId }).sort('-updatedAt');
};

// Virtual: member count (not stored)
teamSchema.virtual('memberCount').get(function memberCount() {
  return this.members ? this.members.length : 0;
});

// Virtual populate: boards of this team (not stored)
teamSchema.virtual('boards', { ref: 'Board', localField: '_id', foreignField: 'team' });

teamSchema.statics.ROLES = TEAM_ROLES;
teamSchema.statics.deriveKey = deriveKey;

module.exports = mongoose.model('Team', teamSchema);
