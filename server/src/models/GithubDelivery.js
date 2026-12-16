const mongoose = require('mongoose');

const { Schema } = mongoose;

// Idempotency record for GitHub webhooks. GitHub retries a delivery when it does not get a
// 2xx in time, and "Redeliver" in the repo settings sends the same delivery again. The
// X-GitHub-Delivery id is the _id, so a second insert fails on the unique _id index and the
// webhook answers { duplicate: true } without doing the work twice.
const githubDeliverySchema = new Schema({
  _id: { type: String }, // X-GitHub-Delivery (a UUID)
  team: { type: Schema.Types.ObjectId, ref: 'Team', required: true },
  event: { type: String, required: true },
  action: { type: String, default: '' },
  result: { type: Schema.Types.Mixed, default: {} }, // short summary of what the delivery changed
  receivedAt: { type: Date, default: Date.now },
});

// TTL index: GitHub only redelivers recent events, so a week of ids is plenty
githubDeliverySchema.index({ receivedAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 7 });

module.exports = mongoose.model('GithubDelivery', githubDeliverySchema);
