"""离线验证正式后端部署的作业边界和命令语法，不连接服务器。"""

from pathlib import Path
import subprocess
import unittest

import yaml


class DeployWorkflowTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        path = Path(__file__).resolve().parents[2] / '.github/workflows/labeling-backend-deploy.yml'
        cls.workflow = yaml.safe_load(path.read_text(encoding='utf-8'))

    def test_deployment_requires_successful_build_and_protected_backend_environment(self) -> None:
        deploy = self.workflow['jobs']['deploy']
        self.assertEqual('build', deploy['needs'])
        self.assertEqual("github.repository == 'tssai-lab/tss-data-labeling' && github.ref == 'refs/heads/backend'", deploy['if'])
        self.assertEqual('labeling-production', deploy['environment'])
        self.assertEqual({'contents': 'read'}, deploy['permissions'])
        build_commands = '\n'.join(step.get('run', '') for step in self.workflow['jobs']['build']['steps'])
        self.assertIn('verify', build_commands)
        self.assertIn("-p 'test_deploy_workflow.py'", build_commands)

    def test_jobs_use_same_source_and_do_not_transfer_github_artifacts(self) -> None:
        for job in self.workflow['jobs'].values():
            steps = job['steps']
            checkout = next(step for step in steps if step.get('uses', '').startswith('actions/checkout@'))
            self.assertEqual('${{ github.sha }}', checkout['with']['ref'])
            self.assertFalse(any(step.get('uses', '').startswith(('actions/upload-artifact@', 'actions/download-artifact@')) for step in steps))
        deploy = self.workflow['jobs']['deploy']['steps']
        command = next(step['run'] for step in deploy if step.get('name') == '从已验证提交构建完整发布包')
        self.assertIn('test "$(git rev-parse HEAD)" = "$GITHUB_SHA"', command)
        self.assertIn('mvn -B -ntp -f labeling-service/pom.xml -DskipTests package', command)
        self.assertIn('pip download --only-binary=:all: --require-hashes', command)
        self.assertIn('pip install --no-index --require-hashes', command)
        self.assertIn('release_bundle.py build', command)
        self.assertIn('release_bundle.py verify', command)
        self.assertEqual(2, command.count('--revision "$GITHUB_SHA"'))
        self.assertIn('release-check/release/runtime_check.py', command)
        package_index = next(index for index, step in enumerate(deploy) if step.get('run') == command)
        self.assertTrue(any(step.get('uses', '').startswith('actions/setup-java@') and step['with']['java-version'] == '17' for step in deploy[:package_index]))
        self.assertTrue(any(step.get('uses', '').startswith('actions/setup-python@') and step['with']['python-version'] == '3.11' for step in deploy[:package_index]))
        self.assertLess(package_index, next(index for index, step in enumerate(deploy) if step.get('name') == '配置 SSH'))

    def test_actual_run_scripts_have_valid_shell_syntax_and_keep_remote_checks(self) -> None:
        for job in self.workflow['jobs'].values():
            for step in job['steps']:
                if 'run' not in step:
                    continue
                with self.subTest(step=step['name']):
                    parsed = subprocess.run(['bash', '-n'], input=step['run'], text=True, capture_output=True, timeout=10)
                    self.assertEqual(0, parsed.returncode, parsed.stderr)
        upload_script = Path(__file__).with_name('upload_release.sh')
        parsed = subprocess.run(['bash', '-n', str(upload_script)], text=True, capture_output=True, timeout=10)
        self.assertEqual(0, parsed.returncode, parsed.stderr)
        steps = self.workflow['jobs']['deploy']['steps']
        latest = next(step['run'] for step in steps if step.get('name') == '确认部署版本仍是分支最新提交')
        self.assertIn('test "$current_sha" = "$GITHUB_SHA"', latest)
        activate = next(step['run'] for step in steps if step.get('name') == '校验并部署标注服务')
        self.assertIn('sha256sum "$artifact"', activate)
        self.assertIn('< labeling-service/deploy-release.sh', activate)

    def test_stream_upload_is_wired_before_activation_and_keeps_host_verification(self) -> None:
        steps = self.workflow['jobs']['deploy']['steps']
        configure = next(step['run'] for step in steps if step.get('name') == '配置 SSH')
        self.assertIn('StrictHostKeyChecking yes', configure)
        self.assertIn('IdentitiesOnly yes', configure)
        upload = next(step['run'] for step in steps if step.get('name') == '上传标注服务发布包')
        self.assertIn('test -w /var/tmp', upload)
        self.assertIn('df -i /var/tmp', upload)
        self.assertIn('bash labeling-service/scripts/upload_release.sh "$artifact" "$remote_bundle" 300s', upload)
        self.assertIn('bash labeling-service/scripts/upload_release.sh labeling-service/scripts/release_bundle.py "$remote_tool" 60s', upload)
        self.assertNotIn('scp ', upload)
        upload_index = next(i for i, step in enumerate(steps) if step.get('name') == '上传标注服务发布包')
        activation_index = next(i for i, step in enumerate(steps) if step.get('name') == '校验并部署标注服务')
        self.assertLess(upload_index, activation_index)
        self.assertNotIn('if', steps[activation_index], '激活步骤应沿用默认的前置成功条件')


if __name__ == '__main__':
    unittest.main()
