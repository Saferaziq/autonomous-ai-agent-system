import { verifyOwnerSession } from './security.js';
import { createOpportunityFeed } from './opportunity-feed.mjs';
export default createOpportunityFeed({verify:verifyOwnerSession});
