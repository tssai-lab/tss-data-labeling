"""离线验证试用账号开通顺序、失败恢复及私有凭据，不访问线上服务。"""

import json
from pathlib import Path
import stat
import tempfile
import unittest
from unittest.mock import patch
import uuid

import provision_trial_account as trial


class TrialAccountTest(unittest.TestCase):
    def setUp(self) -> None:
        # 保留测试目录，遵守不主动删除目录的项目约定。
        self.directory = Path(tempfile.mkdtemp(prefix="tss-trial-account-test-"))
        self.credentials = self.directory / "credentials.json"
        self.actor = str(uuid.uuid4())
        self.calls: list[tuple[str, str]] = []
        self.existing = False
        self.fail_path: str | None = None
        self.admin = True
        self.rows = [{"category": category, "limitSamples": 5000, "usedSamples": 0, "remainingSamples": 5000}
                     for category in trial.CATEGORIES]

    def fake_api(self, base_url: str, method: str, path: str, body: dict | None = None,
                 token: str | None = None) -> object:
        self.calls.append((method, path))
        if self.fail_path == path:
            raise ValueError("模拟服务不可用")
        if path == "/api/user/login":
            if body["username"] == "admin01":
                return {"token": "admin-token", "roleId": 1}
            if not self.existing:
                raise ValueError("试用账号尚未注册")
            return {"token": "trial-token", "roleId": 3}
        if path == "/api/user/register/username":
            self.assertNotIn("roleId", body)
            self.assertEqual(body["password"], body["confirmPassword"])
            self.assertTrue(self.credentials.exists())
            self.assertRegex(body["password"], r"^[A-Za-z0-9]{16}$")
            self.existing = True
            return None
        if path == "/api/labeling/v1/me":
            return {"actorId": self.actor, "labelingAdmin": self.admin if token == "admin-token" else False}
        if path == "/api/labeling/v1/me/sample-quotas":
            return [] if token == "admin-token" else self.rows
        if method == "PUT":
            self.assertEqual(token, "admin-token")
            self.assertEqual(body["limits"], {category: 5000 for category in trial.CATEGORIES})
            return self.rows
        raise AssertionError((method, path))

    def run_provision(self) -> dict:
        with patch.object(trial, "api", side_effect=self.fake_api):
            return trial.provision("http://127.0.0.1:8001", "admin01", "private-admin-password",
                                   "yancheng_trial", self.credentials)

    def test_creates_ordinary_account_and_verifies_all_four_limits(self) -> None:
        result = self.run_provision()
        self.assertEqual(result["status"], "READY")
        self.assertTrue(result["quotaVerified"])
        self.assertIsNone(result["expiresAt"])
        self.assertEqual(stat.S_IMODE(self.credentials.stat().st_mode), 0o600)
        self.assertNotIn("private-admin-password", self.credentials.read_text())
        self.assertLess(self.calls.index(("GET", "/api/labeling/v1/me/sample-quotas")),
                        self.calls.index(("POST", "/api/user/register/username")))

    def test_undeployed_backend_does_not_create_account_or_password_file(self) -> None:
        self.fail_path = "/api/labeling/v1/me/sample-quotas"
        with self.assertRaises(ValueError):
            self.run_provision()
        self.assertFalse(self.credentials.exists())
        self.assertNotIn(("POST", "/api/user/register/username"), self.calls)

    def test_ordinary_caller_cannot_provision_account(self) -> None:
        self.admin = False
        with self.assertRaises(ValueError):
            self.run_provision()
        self.assertFalse(self.credentials.exists())

    def test_failed_configuration_preserves_recovery_credentials_without_ready_status(self) -> None:
        self.fail_path = f"/api/labeling/v1/admin/users/{self.actor}/sample-quotas"
        with self.assertRaises(ValueError):
            self.run_provision()
        saved = json.loads(self.credentials.read_text())
        self.assertEqual(saved["status"], "ACCOUNT_CREATED")
        self.assertFalse(saved["quotaVerified"])
        self.fail_path = None
        self.calls.clear()
        self.assertEqual(self.run_provision()["status"], "READY")
        self.assertNotIn(("POST", "/api/user/register/username"), self.calls)

    def test_readback_mismatch_is_not_delivered_as_success(self) -> None:
        self.rows[0]["limitSamples"] = 10000
        with self.assertRaises(ValueError):
            self.run_provision()
        self.assertFalse(json.loads(self.credentials.read_text())["quotaVerified"])

    def test_rerun_preserves_password_and_existing_usage(self) -> None:
        first = self.run_provision()
        self.rows[0].update(usedSamples=7, remainingSamples=4993)
        self.calls.clear()
        second = self.run_provision()
        self.assertEqual(first["password"], second["password"])
        self.assertEqual(second["quotas"][0]["usedSamples"], 7)
        self.assertNotIn(("POST", "/api/user/register/username"), self.calls)

    def test_incomplete_duplicate_or_invalid_quotas_are_rejected(self) -> None:
        for rows in ([], self.rows[:3], [self.rows[0]] * 4,
                     [{**row, "remainingSamples": 0} for row in self.rows]):
            with self.assertRaises(ValueError):
                trial.verify_quotas(rows, 5000)


if __name__ == "__main__":
    unittest.main()
