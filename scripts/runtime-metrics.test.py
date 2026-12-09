import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('collector', Path(__file__).with_name('collect-runtime-metrics.py'))
collector = importlib.util.module_from_spec(spec)
spec.loader.exec_module(collector)


class MetricsTests(unittest.TestCase):
    def test_memory_uses_available_and_rejects_missing_or_invalid_values(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'meminfo'
            path.write_text('MemTotal: 4194304 kB\nMemFree: 102400 kB\nMemAvailable: 3145728 kB\n')
            value = collector.memory_sample(path)
            self.assertEqual(value['totalBytes'], 4 * 1024 ** 3)
            self.assertEqual(value['availableBytes'], 3 * 1024 ** 3)
            self.assertEqual(value['usedBytes'], 1024 ** 3)
            self.assertEqual(value['usedPercent'], 25)
            for text in ['MemTotal: 4 kB\n', 'MemTotal: 4 kB\nMemAvailable: 5 kB\n',
                         'MemTotal: 0 kB\nMemAvailable: 0 kB\n', 'MemTotal: abc kB\nMemAvailable: 1 kB\n']:
                path.write_text(text)
                self.assertIsNone(collector.memory_sample(path))
            self.assertIsNone(collector.memory_sample(Path(directory) / 'absent'))

    def test_cpu_uses_all_cores_and_rejects_counter_reset(self):
        self.assertAlmostEqual(collector.cpu_percent((1000, 600), (1400, 900)), 25)
        self.assertIsNone(collector.cpu_percent((1000, 600), (900, 500)))

    def test_weighted_average_peak_and_five_minute_eviction(self):
        window = collector.Window(1000)
        window.add_cpu(1000, 1010, 100)
        window.add_cpu(1010, 1020, 20)
        window.add_cpu(1020, 1310, 10)
        snapshot = window.snapshot(1310, 1000, True)
        self.assertAlmostEqual(snapshot['cpu']['averagePercent'], 10.33, places=2)
        self.assertEqual(snapshot['cpu']['peakPercent'], 20)
        self.assertTrue(snapshot['ready'])
        self.assertEqual(snapshot['observedSeconds'], 300)

    def test_counts_errors_percentages_and_rps_with_idle_seconds(self):
        window = collector.Window(1000)
        window.add_cpu(1000, 1300, 5)
        window.add_requests([(1001, 200), (1002, 404), (1003, 500), (999, 503)])
        snapshot = window.snapshot(1300, 1000, True)
        self.assertEqual(snapshot['traffic']['requests'], 3)
        self.assertEqual(snapshot['traffic']['requestsPerSecond'], .01)
        self.assertEqual(snapshot['traffic']['serverErrors'], 1)
        self.assertEqual(snapshot['traffic']['clientErrors'], 1)
        self.assertEqual(snapshot['traffic']['serverErrorPercent'], 33.33)

    def test_warmup_and_missing_log_are_not_fabricated_full_window(self):
        window = collector.Window(1000)
        window.add_cpu(1000, 1010, 5)
        snapshot = window.snapshot(1010, 1000, True)
        self.assertFalse(snapshot['ready'])
        self.assertEqual(snapshot['observedSeconds'], 10)
        self.assertEqual(snapshot['traffic']['requestsPerSecond'], 0)
        self.assertIsNone(window.snapshot(1010, 1000, False)['traffic'])

    def test_log_cursor_partial_line_rotation_and_truncation(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'access.log'
            path.write_bytes(b'1000.000 200\n')
            tail = collector.LogTail(path)
            self.addCleanup(tail.close)
            self.assertEqual(tail.read(1001), [])  # No historical replay at startup.
            with path.open('ab') as stream:
                stream.write(b'1002.000 500')
            self.assertEqual(tail.read(1003), [])
            self.assertTrue(tail.incomplete)
            with path.open('ab') as stream:
                stream.write(b'\n')
            self.assertEqual(tail.read(1004), [(1002, 500)])
            self.assertEqual(tail.read(1005), [])
            old = path.with_suffix('.old')
            path.rename(old)
            path.write_bytes(b'1006.000 404\n')
            with old.open('ab') as stream:
                stream.write(b'1006.000 201\n')
            self.assertCountEqual(tail.read(1007), [(1006, 201), (1006, 404)])
            path.write_bytes(b'1008.0 200\n')
            self.assertEqual(tail.read(1009), [(1008, 200)])
            self.assertEqual(tail.started, 1009)

    def test_installer_preserves_routing_and_is_idempotent(self):
        install_spec = importlib.util.spec_from_file_location('installer', Path(__file__).with_name('install-runtime-metrics.py'))
        installer = importlib.util.module_from_spec(install_spec)
        install_spec.loader.exec_module(installer)
        source = 'server {\n    listen 80;\n}\nserver {\n    listen 443 ssl;\n    auth_basic "Protected";\n    location / { proxy_pass http://127.0.0.1:8080; }\n}\n'
        updated = installer.nginx_config(source)
        self.assertIn('auth_basic "Protected";', updated)
        self.assertIn('proxy_pass http://127.0.0.1:8080;', updated)
        self.assertEqual(updated.count('access_log /var/log/nginx/access.log combined;'), 1)
        self.assertEqual(installer.nginx_config(updated), updated)
        compose = '    volumes:\n      - alina_contact_images:/app/storage\n'
        patched = installer.compose_config(compose)
        self.assertEqual(installer.compose_config(patched), patched)
        with self.assertRaises(ValueError):
            installer.nginx_config('server { listen 80; }')

    def test_snapshot_is_aggregate_only_and_atomically_replaced(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'snapshot.json'
            collector.atomic_snapshot(path, {'schemaVersion': 1})
            self.assertEqual(json.loads(path.read_text()), {'schemaVersion': 1})
            self.assertFalse(path.with_suffix('.tmp').exists())


if __name__ == '__main__':
    unittest.main()
