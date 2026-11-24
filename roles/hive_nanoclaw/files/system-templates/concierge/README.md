# hive/concierge

System template (part of the Hive system, not of any one instance; deployed by `hive_nanoclaw` to a tenant's `templates/hive/concierge`
when a deployment's declared agent names it). It is a persona and two reference files: no skills, no MCP servers, no secrets.

It makes **requests**, not changes. Requests are JSON files in the agent's own workspace (`requests/`), validated and read by the
operator with `scripts/hive requests <deployment>`. Anything that changes the installation goes through the operator's normal pipeline:
declared in Ansible, dry run, approval at the CLI, apply, verify.

Run it with `cli_scope` disabled and no mounts: it needs nothing outside its own workspace.
