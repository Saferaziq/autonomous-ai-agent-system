// Standalone entry for environments without the Vercel Hobby function-count limit.
// On Hobby, vercel.json routes this view through the existing browse lambda.
export { default } from '../lib/ujang/opportunity-feed-route.js';

// Owner review history is projected read-only by the existing opportunity-feed handler.
