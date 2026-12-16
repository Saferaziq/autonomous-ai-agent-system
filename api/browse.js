import browse from '../lib/ujang/browse-route.js';
import readOpportunities from '../lib/ujang/opportunity-feed-route.js';
export default async function handler(req,res){
  if(req.query?.nxa_view==='opportunity-drafts' && req.query?.view==='opportunities')
    return readOpportunities(req,res);
  return browse(req,res);
}
