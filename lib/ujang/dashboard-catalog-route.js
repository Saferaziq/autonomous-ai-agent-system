import { verifyOwnerSession } from './security.js';
import catalog from './dashboard-catalog.cjs';
export default catalog.createCatalog({verify:verifyOwnerSession});
