const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const { Schema } = mongoose;

const userSchema = new Schema(
  {
    name: { type: String, required: [true, 'Name is required'], trim: true, minlength: 2, maxlength: 60 },
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true, // unique index: no two accounts with the same email
      lowercase: true,
      trim: true,
      match: [/^\S+@\S+\.\S+$/, 'Invalid email'],
    },
    // never returned by default; not needed for accounts that sign in with GitHub
    password: {
      type: String,
      required: [function needsPassword() { return !this.githubId; }, 'Password is required'],
      minlength: 8,
      select: false,
    },
    avatarUrl: { type: String, default: '' },
    role: { type: String, enum: ['user', 'admin'], default: 'user' }, // platform role, not team role
    isActive: { type: Boolean, default: true },
    // GitHub username: links merged PRs and commits to this person (contribution stats)
    githubLogin: {
      type: String,
      trim: true,
      lowercase: true,
      default: '',
      match: [/^$|^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/, 'Not a valid GitHub username'],
    },
    // Set by "Sign in with GitHub": GitHub's numeric user id never changes, even when the
    // username does, so it is what links the account (unique, sparse: most users have none)
    githubId: { type: Number, default: undefined },
    githubLinkedAt: { type: Date, default: null },
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      // hide password and __v whenever a user is sent as JSON
      transform: (_doc, ret) => {
        delete ret.password;
        delete ret.__v;
        delete ret.id;
        return ret;
      },
    },
  }
);

userSchema.index({ githubId: 1 }, { unique: true, partialFilterExpression: { githubId: { $type: 'number' } } });

// Mongoose middleware: hash the password before saving (only when it changed)
userSchema.pre('save', async function hashPassword() {
  if (!this.isModified('password')) return;
  this.password = await bcrypt.hash(this.password, 10);
});

// Instance method
userSchema.methods.comparePassword = function comparePassword(plain) {
  if (!this.password) return Promise.resolve(false); // GitHub-only account: no password to match
  return bcrypt.compare(plain, this.password);
};

// Static method
userSchema.statics.findByEmail = function findByEmail(email) {
  return this.findOne({ email: String(email).toLowerCase().trim() });
};

module.exports = mongoose.model('User', userSchema);
