import { verifyOwnerSession } from './security.js';
import feedCore from './opportunity-feed.cjs';
const { createOpportunityFeed } = feedCore;
export default createOpportunityFeed({verify:verifyOwnerSession});
