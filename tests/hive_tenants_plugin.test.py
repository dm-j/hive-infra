"""Tests for vars_plugins/hive_tenants.py (the part that does not need Ansible). Run: python tests/hive_tenants_plugin.test.py"""
import importlib.util
import json
import os
import sys
import tempfile
import unittest

here = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('hive_tenants', os.path.join(here, '..', 'vars_plugins', 'hive_tenants.py'))
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


def tenant(name, **dep):
    return {'format': 1, 'deployment': dict({'name': name, 'uid': 1001}, **dep), 'stack': {'account': name, 'prefixrouter_port': 8787}}


class LoadTenants(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp()

    def put(self, fn, doc):
        with open(os.path.join(self.d, fn), 'w', encoding='utf-8') as f:
            f.write(doc if isinstance(doc, str) else json.dumps(doc))

    def test_missing_or_empty_directory_means_no_tenants_not_the_shared_defaults(self):
        self.assertEqual(mod.load_tenants(os.path.join(self.d, 'nope')), {'hive_deployments': [], 'hive_inference_stacks': []})
        self.assertEqual(mod.load_tenants(self.d), {'hive_deployments': [], 'hive_inference_stacks': []})

    def test_reads_every_tenant_in_name_order_and_keeps_deployment_and_stack_aligned(self):
        self.put('oak.json', tenant('oak', uid=1002))
        self.put('maple.json', tenant('maple'))
        self.put('README.txt', 'not a tenant')
        r = mod.load_tenants(self.d)
        self.assertEqual([x['name'] for x in r['hive_deployments']], ['maple', 'oak'])
        self.assertEqual([x['account'] for x in r['hive_inference_stacks']], ['maple', 'oak'])

    def test_a_broken_file_is_an_error_not_a_silent_omission(self):
        self.put('bad.json', '{not json')
        with self.assertRaises(ValueError) as c:
            mod.load_tenants(self.d)
        self.assertIn('bad.json', str(c.exception))

    def test_file_name_stack_and_duplicates_must_agree(self):
        self.put('a.json', tenant('b'))
        with self.assertRaises(ValueError):
            mod.load_tenants(self.d)
        os.remove(os.path.join(self.d, 'a.json'))
        t = tenant('c'); t['stack']['account'] = 'other'
        self.put('c.json', t)
        with self.assertRaises(ValueError):
            mod.load_tenants(self.d)

    def test_a_file_without_a_stack_is_refused(self):
        self.put('d.json', {'deployment': {'name': 'd'}})
        with self.assertRaises(ValueError):
            mod.load_tenants(self.d)


class Plugin(unittest.TestCase):
    class Host:
        def __init__(self, name, vars_):
            self.name, self._v = name, vars_

        def get_vars(self):
            return self._v

    def test_only_a_host_that_declares_the_directory_gets_tenants(self):
        d = tempfile.mkdtemp()
        with open(os.path.join(d, 'x.json'), 'w') as f:
            json.dump(tenant('x'), f)
        p = mod.VarsModule()
        got = p.get_vars(None, '', [self.Host('hive', {'hive_tenants_dir': d})])
        self.assertEqual([t['name'] for t in got['hive_deployments']], ['x'])
        self.assertEqual(p.get_vars(None, '', [self.Host('hive', {})]), {})          # the live host: untouched
        self.assertEqual(p.get_vars(None, '', [self.Host(None, {'hive_tenants_dir': d})]), {})  # a group, not a host


if __name__ == '__main__':
    unittest.main(verbosity=1)
