// Standalone entry for environments not using the existing browse rewrite.
// Vercel production routes ?view=opportunities through api/browse.js;
// do not include a separate function in source-preserving deployments.
export { default } from '../lib/ujang/opportunity-feed-route.js';
