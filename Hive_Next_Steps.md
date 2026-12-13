# Hive: Next Steps

*From a successful integration test to a repeatable, tenant-ready installation*

Implementation plan • 2 December 2026 • Working draft

## 1. Objective

Deliver a Hive-specific installer that provisions a secure, usable host, then allows its administrator to create tenants on demand. A zero-tenant Hive is a valid successful installation. Optionally, the installer creator can seed declarative tenant and agent configurations for immediate or subsequent provisioning. Do not create a test tenant or automatically launch a tenant chat as a condition of host installation.

### Current baseline

The Debian 13 test host reached 81 successful Ansible tasks, zero failures and zero changes during verification, then successfully exchanged messages with Concierge over the real inference path. This establishes a working integration baseline, not proof of a clean unattended installation: several manual corrections were required.

| **Area**                   | **Evidence / disposition**                                                                                                                                                            |
|----------------------------|---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| **Installer**              | Visible sudo prompts, live verification tasks and live errors demonstrated. Setup-status publication was another hidden interactive step; its permanent patch still needs validation. |
| **Provisioning**           | Missing `backup/now` grant repaired by running the reconciler as testowner. Initial-creation patch not yet proven on a fresh agent.                                                     |
| **Verification**           | Empty SSH key file hash corrected; subsequent verification passed.                                                                                                                    |
| **Networking / inference** | Rootless Docker restart restored DNS after Tailscale changed the host resolver. Exact `ollama.com` credential pattern enabled inference.                                                |
| **Repository**             | Deployment host uses read-only credentials. Local fixes must be reviewed and moved upstream from a development checkout.                                                              |

### Non-negotiable boundaries

Retain rootless Docker, tenant isolation, root-owned shared code, loopback-only management exposure, per-agent grants and provider secret isolation. Do not trade these away for installer convenience. The host administrator and tenant owner are distinct roles, even if one person occupies both.

## 2. Stabilise the existing installer

Priority P0 — consolidate local fixes and eliminate known blockers before restructuring. Paths below refer to hive-infra. Changes shown are implementation targets, not a patch already applied upstream.

### P0.1 Operator interaction and observable progress

- `scripts/hive`: route `need_sudo` password input, prompt and trailing newline through `/dev/tty`; handle unavailable terminals explicitly. Use a noninteractive path only with an approved credential mechanism. Keep passwords out of logs and preserve secure temporary-file cleanup.

```bash
if ! read -r -s -p "[sudo] password for $USER: " pw </dev/tty 2>/dev/tty; then
  echo "Cannot read sudo password from terminal" >&2; exit 1
fi
echo >/dev/tty
```

- `scripts/install-hive.sh`: stream verification through tee -a "\$LOG" and an awk filter; enable `pipefail`, `ANSIBLE_NOCOLOR=1` and PYTHONUNBUFFERED=1. Emit PLAY/TASK headings, flush output, and match `[ERROR]:` anywhere in a line (the anchored filter missed a real error). Preserve unfiltered logs and true exit status.

```bash
awk '/^(PLAY|TASK) / {sub(/ +[*]+ *$/, ""); print "   ... " $0; fflush()}
index($0,"[ERROR]:")>0 {print "   ERROR: " substr($0,index($0,"[ERROR]:")+9); fflush()}'
```

- Announce `setup-status --publish` before invoking it; show its interactive prompt and output, log safely and report failure rather than swallowing it with `|| true`. Consider an explicit noninteractive confirmation flag only after reviewing the publication contract.

- Audit every blocking operation (build, provider onboarding, status publication, chat launch). Separate prompts from diagnostics; show current step, elapsed time or heartbeat for long tasks, and outcome. Avoid logging sensitive output indiscriminately.

### P0.2 Repository and recovery hygiene

- Export tracked local changes with `git diff HEAD`; inspect `git status` for untracked files and compare deployed copies against source. Review and apply the patch on a writable development checkout, then commit and push. Keep the host token read-only.

- Investigate Git credential storage lock errors and any stale build markers. Replace blind completion markers with versioned, verifiable checkpoints; changed declarations or code must trigger appropriate reconciliation. Preserve operator data on retries.

Acceptance: no hidden prompts; failures visible in the foreground and recorded in the log; repeat execution resumes safely; upstream contains the tested fixes.

## 3. Correct provisioning and verification

### P0.3 Agent reconciliation

`roles/hive_nanoclaw/files/hive-agents-reconcile.mjs`: the observed code only inspects declared shims when the group exists. The provisional patch records missing grants for groups that do not yet exist:

```javascript
if (Array.isArray(a.shims)) {
  const rows = g ? (state.shims || []).filter((r) => r.agent_group_id === g.id) : [];
  // Existing grant comparison logic follows.
}
```

Confirm control flow: group creation must precede grants. Prefer refreshing state after dependency creation or bounded reconciliation to convergence if other dependencies have the same issue. Preserve additive grants and the tenant ceiling; report undeclared grants instead of silently revoking them. Test fresh creation, existing missing grants, repeat apply and denied grants.

`roles/hive_nanoclaw/tasks/tenant.yml`: review `failed_when` (rc 1 with a summary is accepted) and `changed_when` (currently does not explicitly match “granted”). Distinguish intentional drift from missing required configuration, and report successful mutations correctly. Do not simply classify every rc 1 as fatal without examining the reconciler contract.

### P0.4 SSH verifier: zero-key deployments

`playbooks/verify.yml`, SSH entry assertion near line 1556: a zero-key tenant produces a zero-byte `authorized_keys` file, but the verifier previously hashed a single newline. Append a newline only for nonempty keys:

```yaml
want_sha: "{{ ((expected_lines | join('\n')) ~ ('\n' if dep.ssh_keys else '')) | hash('sha256') }}"
```

Retain exact hash, file ownership/mode, key-only authentication and per-key restrictions. Regression cases: zero keys, one key, multiple keys (sorted), mixed chat/files restrictions and tampering.

### P0.5 DNS, credentials and end-to-end readiness

- Host DNS worked while OneCLI failed. A tenant rootless Docker restart regenerated stale upstream resolver information and restored resolution. Enrol optional Tailscale before launching Hive services; verify DNS from authorised egress services. Document recovery after DNS changes and test later changes. Do not hardcode application DNS or widen network access.

- OneCLI: grant Ollama credentials to the actual requesting identity (PrefixRouter), match exact host `ollama.com` rather than `*.ollama.com`, and validate required credential injection. Keep secret values out of manifests, logs and command arguments.

- Require bounded real inference for tenant readiness; distinguish DNS, credential, provider and delivery failures. Do not mark provider setup complete merely because the operator confirmed an action. Host-only verification must not require a tenant or provider key.

## 4. Separate host and tenant lifecycles

Priority P1 — define stable lifecycle entry points and separate host-ready from tenant-ready. The current test tenant is `testowner` in the logs; remove the implicit test deployment from production defaults, without deleting existing tenants.

| **Lifecycle**      | **Contract**                                                                                                                                                                        |
|--------------------|-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| **Host install**   | Install Debian and shared Hive prerequisites, host policies, pinned tooling and tenant-management entry points. Verify with zero tenants; no provider onboarding or automatic chat. |
| **Tenant declare** | Create or import validated desired state: identity, resource allocations, service choices, access and permission ceilings, optional agent declarations.                             |
| **Tenant apply**   | Provision or reconcile account, storage, rootless Docker and requested tenant services; apply declared agents and grants in dependency order.                                       |
| **Tenant onboard** | Configure provider and channel credentials securely, publish setup status, and optionally connect to Concierge. Resume from the last verified checkpoint.                           |
| **Tenant verify**  | Validate isolation, declared services, agents, grants and real inference where required. Expose pending operator steps separately from failed required checks.                      |

### One declarative model, multiple entry points

Interactive tenant creation, a hand-authored manifest, and the Installer Creator must feed the same validator and Ansible/reconciliation pipeline. The wizard edits desired state; it does not implement a second provisioning system. Start from the existing `hive_deployments` inventory schema rather than inventing a parallel format.

```yaml
# Illustrative desired state fragment (not a new schema)
hive_deployments:
  - name: exampleowner
    nanoclaw: true
    ssh_keys: []
    nanoclaw_shims:
      ceiling: [backup/now]
    agents:
      - folder: concierge
        name: Concierge
        template: hive/concierge
        shims: [backup/now]
```

The fragment omits required account, port and service fields. Validate against the actual inventory; allocate UID/GID, sub-ID ranges, paths and ports safely without collisions. Use secret references and secure enrollment rather than literal keys.

### Proposed operator interface

hive install / verify-host; hive tenant create / import / plan / apply / list / verify / chat. Names are illustrative; evolve `scripts/hive` rather than create competing tools. Host install finishes with next-step instructions, optionally offering to apply supplied tenant declarations.

## 5. Make Concierge a tenant control plane

Priority P2 — Concierge is intended to help a tenant user, who need not be the host owner, create and configure one or more agents within their tenant. The current disabled CLI and written-request-only workflow are too restrictive for routine tenant administration.

| **Authority**          | **Responsibilities and restrictions**                                                                                                                            |
|------------------------|------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| **Host administrator** | Create tenants, assign quotas and capability ceilings, maintain host and shared software; review requests outside tenant authority.                              |
| **Tenant owner**       | Authorise tenant-local agent management, choose templates, models, channels, credentials and allowed capabilities.                                               |
| **Concierge**          | Discover available resources; guide setup; create/configure agents and wiring, manage approved schedules and grant permitted capabilities on the owner’s behalf. |
| **Ordinary agents**    | Perform assigned work with explicitly granted capabilities; no implicit administration authority.                                                                |

### Capability design

- Expose structured tenant-scoped administrative operations through restricted `ncl` access or dedicated shims/API. Choose the mechanism after inspecting existing APIs. Do not enable unrestricted shell, Docker socket or host administration access merely to make onboarding work.

- Enforce caller identity, target tenant, capability ceilings and operation-specific authorisation at the trusted implementation boundary, not just in the agent prompt. Do not permit self-escalation, cross-tenant access or direct access to provider secret values.

- Allow safe reads directly; define tenant-owner authorisation for mutations, explicit confirmation for destructive changes, and host-admin escalation only for operations outside the tenant ceiling. Approval semantics and the initial capability set remain open decisions.

- Maintain a coherent desired-state authority. Concierge changes must not conflict with host-managed Ansible declarations: define which fields are host-owned versus tenant-owned, and where tenant intent persists. Reconciliation must preserve authorised tenant customisations.

### Acceptance scenario

A tenant owner connects through an authorised channel, asks Concierge to create a second assistant, chooses a model and capabilities, and confirms the action. Concierge creates and verifies the agent within the existing tenant without host-admin intervention. An attempt to exceed the ceiling or target another tenant is denied and audited. Agent and owner channel access remain isolated.

## 6. Installer Creator and delivery gates

Priority P3 — implement the Hive-specific bootable USB creator after host and tenant entry points stabilise. Prefer cross-platform operation (Windows, Linux, macOS); Windows-only is acceptable if media-writing constraints make portability disproportionate.

### Builder requirements

- Obtain or reuse a Debian ISO; gather hostname, locale/time zone, account and authentication settings, target disk selection and SSH public keys. Generate unattended media; require explicit confirmation before destructive disk writes. Do not embed private SSH keys or reusable secrets.

- Optional Tailscale: install and enable it, present the browser authorisation URL at first boot for use on any device, then display SSH connection details. Base installation and LAN SSH should remain usable if enrollment is deferred. Complete enrollment before starting rootless Docker where practical.

- Retrieve pinned Hive code with read-only credentials. Optionally seed real tenant and agent declarations, then use the same tenant workflow as post-install creation. Default to host-ready with zero tenants. Keep provider secret enrollment secure; evaluate supported OneCLI automation against the pinned version.

- Make checkpoints explicit, resumable and sensitive to changed input. Do not store reusable secrets on USB, in generated manifests or logs; protect any necessary short-lived bootstrap credentials and remove them after use.

### Implementation sequence and regression gates

| **Gate**              | **Evidence required**                                                                                                                                                     |
|-----------------------|---------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| **P0: Stabilise**     | Upstream fixes reviewed; repeat apply/check; initial shim grant and zero-key cases covered; prompts and error reporting exercised.                                        |
| **P1: Host / tenant** | Fresh host with zero tenants passes; create tenant interactively and from a manifest; retry safely; second tenant has distinct allocations and isolation.                 |
| **P2: Concierge**     | Tenant owner creates a second agent; allowed grants work; ceiling, cross-tenant and destructive-action controls tested; authorised local edits survive reconciliation.    |
| **P3: USB builder**   | Fresh bare-metal run with and without Tailscale; no implicit test tenant; optional seeded tenant/agents; successful provider inference and chat delivery when configured. |

### Open decisions and evidence limits

CLI names, manifest ownership model, Concierge authorisation granularity, credential enrollment mechanism and cross-platform implementation are proposals. The initial-creation grant patch, permanent setup-status feedback change, DNS change handling and automated inference checks need regression tests. Backup escrow, remote backups and other optional services remain separate operator decisions. This plan is based on the observed installation transcript, not a fresh audit of the current repository.
