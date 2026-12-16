# NXA GitHub read path
This review only adjusts the existing owner-authenticated list_repos action.
It sends GET only to the two fixed NXA repository URLs, rejects redirects,
and returns verified repo metadata and an allowlisted error for each repo.
A partial response is not write permission. No credentials or upstream
response bodies are returned. The existing session check and write denials
remain in place.

Vercel production currently uses a separately staged source bundle with a
lab research router. Do not deploy this branch as a full replacement. First
apply the list_repos-only adapter atop the actual deployed bundle without
changing that existing route. Update Chat to show repos when status is PARTIAL
and show the safe per-repo status for unavailable entries. Test the exact
live owner session and verify an unauthenticated request is always rejected.
Retain the previous deployment as rollback. Do not copy a broader token or
fall back to a write credential to repair a read connection.

Future write access, not included here: separate credentials scoped to an
explicit development repository, new non-production branch only, isolated
tests without production credentials, and Draft PR. No main/release edits,
shell access, automatic deployment, or automatic merge.
