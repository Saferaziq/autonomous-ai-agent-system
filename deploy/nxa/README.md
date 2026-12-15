# NXA autonomous brain — review and rollout

This branch packages modules separately from the dashboard. It does not replace the
installed v2 worker or include any VPS credentials. Smoke candidate 41a6a8d is a
commit in the VPS workspace, not the GitHub base commit.

## 1. Reconcile the existing goal before submitting another

As the VPS operator, read the same Git repo **as nxa-dev**:
    
    sudo -u nxa-dev git -C /opt/nexaflow-workspace log -n 2 --oneline
    sudo -u nxa-dev git -C /opt/nexaflow-workspace status --short --untracked-files=no

A 0600 ref owned by nxa-dev is normal with umask 0077. Do not make .git world
readable, add Git global safe.directory exceptions, or recursively chown the
VPS. Verify the workspace and its .git belong to nxa-dev. If a root-created ref
or lock is encountered, inspect the exact path and repair only proven wrong
ownership with the worker stopped. Do not remove an active lock.

1. From this pinned review checkout, stage the hook output; this changes no installed file:

       stage="$(mktemp -d)"
       python3 deploy/nxa/stage_worker_hook.py /opt/nxa-worker/autonomous_worker.py "$stage/autonomous_worker.py"
       diff -u /opt/nxa-worker/autonomous_worker.py "$stage/autonomous_worker.py"

2. After review, back up the current worker and stop it for the install. Use
   exact root-owned, non-writable program paths; keep the existing environment
   and sandbox settings.

       sudo systemctl stop nxa-autonomous-worker.service
       sudo install -d -m 0700 /var/backups/nxa-brain-r1
       sudo cp -an /opt/nxa-worker/autonomous_worker.py /var/backups/nxa-brain-r1/
       sudo install -o root -g root -m 0644 worker/nxa_merge_recovery.py /opt/nxa-worker/nxa_merge_recovery.py
       sudo install -o root -g root -m 0644 worker/nxa_project.py /opt/nxa-worker/nxa_project.py
       sudo install -o root -g root -m 0755 "$stage/autonomous_worker.py" /opt/nxa-worker/autonomous_worker.py

3. With the existing worker still stopped, dry-run one recovery using the existing
   service identity and EnvironmentFile. This prints only a classification:

       sudo systemd-run --wait --pipe --collect -p User=nxa-dev -p Group=nxa-dev \
         -p EnvironmentFile=/opt/nexaflow-workspace/.env \
         -p NoNewPrivileges=yes -p ProtectSystem=strict -p PrivateTmp=yes \
         -p ReadWritePaths=/opt/nexaflow-workspace \
         /usr/bin/python3 -B /opt/nxa-worker/nxa_merge_recovery.py fd7e7f07-2de5-4c16-bdf0-b9d195f9a8f9

4. Restart the existing worker with systemctl. Recovery now runs once at startup
   and then every five minutes inside the same worker, before it claims other jobs.
   New merges share this verifier; a failure after recording the merge receipt
   leaves it pending for reconciliation rather than discarding it.
   If the exact tested commit is already an ancestor, it only confirms the result.
   Otherwise it fast-forwards only from the original base, with clean tracked files
   and matching goal trailer/diff hash/test evidence. Never resubmit the old goal.
   The result must be confirmed in Supabase before declaring COMPLETED. Any db
   rejection keeps the same job and surfaces a sanitized HTTP / Postgres code.
   If the actual error is SQLSTATE 23514 for the old status CHECK, review
   migrate-completed.sql on the exact VPS database before applying it. The SQL
   is not needed for authentication, network, or schema-cache errors.

5. Verify Git again as nxa-dev and read the same job via the Windows CLI. Suspend
   rollout on unexpected status or history. Roll back the hook with stop, restore
   the single backup .py with install -m 0755, restart. Do not reset main or delete
   audit rows; a Git revert, if warranted, is a separate explicit change.

## 2. Private research account and timer

Create the dedicated, non-login nxa-brain system account independently of nxa-dev.
The intended directory layout is:

    /opt/nxa-business/           root:root           0755
    /opt/nxa-business/.env       root:root           0600 (systemd reads it)
    /opt/nxa-business/private/   nxa-brain:nxa-brain  0700
    /opt/nxa-business/projects/  nxa-dev:nxa-dev      0700

Create /opt/nexaflow-workspace/projects likewise as nxa-dev:nxa-dev, mode 0700.
Do not add either identity to production groups or give them access to production
DB credentials. Before enabling the timer, verify **both** identities are denied
read/write traversal of the actual Kas/HRD directories and credential files, and
that no Kas/HRD keys or Docker socket are mounted into the research service.
The unit does not know the private paths of production data, so OS permission
checks are a required provisioning step, not an assumption.

Use sudoedit to configure the research-only .env. No data/service-role key from
the dev worker is needed by the research account.

    NXA_PUBLIC_FEEDS='["https://YOUR-APPROVED-PUBLISHER/feed.xml"]'
    # Optional. Only configure an Owner-approved n8n endpoint for drafting/reporting:
    # N8N_WEBHOOK_URL=https://...
    # N8N_WEBHOOK_TOKEN=...

Do not use the placeholder as a real source. Add up to six public HTTPS RSS/Atom
feeds. The collector records links and hypotheses in a private SQLite database,
generates a small JSON draft batch, and sends it only if the webhook is set.
Each finding includes a templated product/development brief with synthetic-data QA
and auto_merge=false. Configure n8n to deduplicate by draft id (at-least-once delivery), optionally
persist to a dedicated Supabase draft table with an insert-only credential and
never route these items to shell execution or customer outreach. There is no
direct Supabase writer in this module. A feed match is not evidence of buying intent.

The timer runs at minute 00 and 30. The brain cannot see the VPS /opt tree except
its program and private state directory, and /srv is hidden. The .env is read
by systemd before it builds the service mount namespace. Production secrets in
other locations still need OS access checks before activation.

Install worker/nxa_brain.py to /opt/nxa-worker/nxa_brain.py root-owned mode 0644;
install nxa-brain.service and nxa-brain.timer from this directory to
/etc/systemd/system with mode 0644. Run systemctl daemon-reload. Start the
oneshot once with no N8N_WEBHOOK_URL, verify drafts and peak memory, then enable
the timer. The unit sets MemoryHigh=32 MiB and MemoryMax=40 MiB; check MemoryPeak
on the VPS under real feeds before relying on that headroom. Stop/disable the
timer to roll back; keep the private DB unless the Owner requests removal.

## 3. Project-defined pipelines

Each nxa-dev-owned project in the two projects/ roots supplies nxa-project.json:

    {"checks":[["python3","-m","unittest","discover"],["node","--test","spec.mjs"]]}

This is argv per project, not a fixed catalog and not host shell. Put only the
checks appropriate for the repo. Provision rootless Docker for nxa-dev and preload
a trusted digest-pinned test image with the required runtimes and dependencies,
then use the separate runner:

    sudo -u nxa-dev env NXA_PROJECT_IMAGE='your-image@sha256:...' \
      /usr/bin/python3 /opt/nxa-worker/nxa_project.py workspace project-name

Use business instead of workspace for the second tree. The runner refuses
root/system Docker, mounts only a filtered snapshot, and gives no secrets
or network to the project code. Project integration with an external webhook or
API can be written and tested with fixtures. A real network-connected integration
needs its own non-root app account and scoped integration credential. The additive worker hook also accepts this goal (set NXA_PROJECT_IMAGE in the existing worker EnvironmentFile without changing credentials):

    {"summary":"Build landing page","project_pipeline":{"root":"workspace","project":"landing-page"}}

Use the existing dispatch CLI to queue it; the hook reads the named project's
manifest and runs it without per-step prompting. It does not change the legacy
worker's project-file rules, grant network to build code, or auto-deploy. Running the older v2 Docker tests does not demonstrate that rootless
Docker is available; verify it separately.

Local acceptance: python3 -m unittest discover -s tests -p test_nxa_brain_review.py -v.
Real webhook, systemd timer, VPS peak RSS, rootless image and Supabase migration
must be verified in the live review separately.
