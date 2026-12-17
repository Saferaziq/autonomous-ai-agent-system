import { verifyOwnerSession } from './security.js';
import feed from './governance-feed.cjs';
export default feed.createGovernanceFeed({verify:verifyOwnerSession});
