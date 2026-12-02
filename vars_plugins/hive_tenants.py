# Feeds the tenants declared on a RUNNING host into the playbooks.
#
# Each tenant is one file in the host's tenant directory (default /etc/hive/tenants.d/<name>.json, written by `scripts/hive tenant add`):
#   {"format": 1, "deployment": {...a hive_deployments entry...}, "stack": {...a hive_inference_stacks entry...}}
# For a host that sets `hive_tenants_dir` in its inventory this plugin supplies hive_deployments and hive_inference_stacks from those files
# (both always, so an empty directory means "no tenants", never "the shared default tenants"). A host that does not set it (the live host,
# which declares its tenants in host_vars) is not touched.
#
# Why a plugin and not a template in host_vars: scripts/hive reads these two variables through `ansible-inventory --host hive` in many places,
# which shows raw data, not rendered templates.
import json
import os

DOCUMENTATION = """
    name: hive_tenants
    version_added: "2.10"
    short_description: Tenants declared in a directory on the host
    description:
        - Supplies hive_deployments and hive_inference_stacks from the JSON files in the host's C(hive_tenants_dir).
    options: {}
"""

try:  # the pure function below is also used by the tests, which run without Ansible
    from ansible.plugins.vars import BaseVarsPlugin
except ImportError:  # pragma: no cover
    BaseVarsPlugin = object


def load_tenants(directory):
    """Return ({'hive_deployments': [...], 'hive_inference_stacks': [...]}), files read in name order. Refuses a malformed file loudly:
    a half-read tenant list would let an apply quietly leave a tenant out."""
    deployments, stacks, seen = [], [], set()
    if os.path.isdir(directory):
        for fn in sorted(os.listdir(directory)):
            if not fn.endswith('.json'):
                continue
            path = os.path.join(directory, fn)
            try:
                with open(path, encoding='utf-8') as f:
                    t = json.load(f)
                dep, stack = t['deployment'], t['stack']
                name = dep['name']
                if stack['account'] != name:
                    raise ValueError('stack.account must equal deployment.name')
                if fn != name + '.json':
                    raise ValueError('the file must be called <name>.json')
                if name in seen:
                    raise ValueError('duplicate tenant name')
            except (OSError, ValueError, KeyError, TypeError) as e:
                raise ValueError('tenant file %s is not usable: %s' % (path, e))
            seen.add(name)
            deployments.append(dep)
            stacks.append(stack)
    return {'hive_deployments': deployments, 'hive_inference_stacks': stacks}


class VarsModule(BaseVarsPlugin):
    REQUIRES_ENABLED = True  # enabled by name in ansible.cfg (vars_plugins_enabled)

    def get_vars(self, loader, path, entities, cache=True):
        if BaseVarsPlugin is not object:
            super(VarsModule, self).get_vars(loader, path, entities)
        out = {}
        for entity in entities if isinstance(entities, list) else [entities]:
            # Only a host (not a group) that opts in by declaring hive_tenants_dir in the inventory.
            get = getattr(entity, 'get_vars', None)
            directory = (get() if callable(get) else {}).get('hive_tenants_dir')
            if getattr(entity, 'name', None) is None or not directory:
                continue
            out.update(load_tenants(directory))
        return out
