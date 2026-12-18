import instagram from '../lib/ujang/instagram-route.js';
import browse from '../lib/ujang/browse-route.js';
import readOpportunities from '../lib/ujang/opportunity-feed-route.js';
import readGovernance from '../lib/ujang/governance-feed-route.js';
import readCatalog from '../lib/ujang/dashboard-catalog-route.js';
export default async function handler(req,res){
  if(req.query?.ig_route) return instagram(req,res);
  if(req.query?.nxa_view==='opportunity-drafts' && req.query?.view==='opportunities')
    return readOpportunities(req,res);
  if(req.query?.nxa_view==='governance' && req.query?.view==='governance')
    return readGovernance(req,res);
  if(req.query?.nxa_view==='dashboard-catalog' && ['catalog','connections'].includes(req.query?.view))
    return readCatalog(req,res);
  return browse(req,res);
}
