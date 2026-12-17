const REPOS = Object.freeze([
  'Saferaziq/autonomous-ai-agent-system',
  'Saferaziq/ujang-cron-worker'
]);
const branchPattern = /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$/;
function safeFailure(error) {
  if (error?.status === 401) return 'CREDENTIAL_REJECTED';
  if (error?.status === 403) return 'ACCESS_DENIED';
  if (error?.status === 404) return 'REPO_NOT_VISIBLE';
  if (error?.status === 429) return 'RATE_LIMITED';
  return 'UPSTREAM_UNAVAILABLE';
}
// A fixed list: no requested repo, host, path, ref, command, or write operation.
async function readNxaRepos({ownerVerified, token, fetcher=fetch}={}) {
  if (ownerVerified !== true) return {http:403,body:{ok:false,status:'OWNER_REQUIRED'}};
  if (typeof token !== 'string' || !token.trim()) return {http:503,body:{ok:false,status:'MISSING_CONFIG'}};
  const results = await Promise.all(REPOS.map(async full_name => {
    try {
      const r = await fetcher('https://api.github.com/repos/'+full_name, {
        method:'GET',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(7000),
        headers:{Accept:'application/vnd.github+json',Authorization:'Bearer '+token}
      });
      if (!r.ok) return {full_name,status:safeFailure(r)};
      const repo = await r.json();
      if (repo?.full_name !== full_name || typeof repo.private !== 'boolean' ||
          typeof repo.default_branch !== 'string' || !branchPattern.test(repo.default_branch)) {
        return {full_name,status:'UPSTREAM_UNCONFIRMED'};
      }
      return {full_name,status:'VERIFIED',private:repo.private,default_branch:repo.default_branch,
        html_url:'https://github.com/'+full_name};
    } catch {
      return {full_name,status:'UPSTREAM_UNAVAILABLE'};
    }
  }));
  const repos=results.filter(row=>row.status==='VERIFIED');
  const unavailable=results.filter(row=>row.status!=='VERIFIED');
  return {http:repos.length?200:502,body:{
    ok:repos.length>0, status:!repos.length?'FAILED':unavailable.length?'PARTIAL':'VERIFIED',
    count:repos.length, repos, unavailable
  }};
}

module.exports = Object.freeze({readNxaRepos});
