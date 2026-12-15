"""Adapter for the existing NXA python-test Docker profile."""
from pathlib import Path
import subprocess
import unittest

ROOT = Path(__file__).resolve().parent

class ClinicNoShowTest(unittest.TestCase):
    def test_calculator_and_contact_units(self):
        result = subprocess.run(
            ["node", "--test", "tests/clinic-noshow.test.mjs"],
            cwd=ROOT, text=True, capture_output=True, timeout=25, check=False,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_static_assets_parse(self):
        for name in ("calculator.mjs", "page.mjs"):
            with self.subTest(name=name):
                result = subprocess.run(
                    ["node", "--check", "public/klinik-bogor/" + name],
                    cwd=ROOT, text=True, capture_output=True, timeout=10, check=False,
                )
                self.assertEqual(result.returncode, 0, result.stderr)

    def test_no_server_or_external_dependencies(self):
        path = ROOT / "public/klinik-bogor"
        for asset in ("styles.css", "page.mjs", "calculator.mjs"):
            self.assertTrue((path / asset).is_file())
        source = (path / "index.html").read_text(encoding="utf-8")
        self.assertIn("connect-src 'none'", source)
        self.assertIn("form-action 'none'", source)
        self.assertNotIn('name="patient"', source)
