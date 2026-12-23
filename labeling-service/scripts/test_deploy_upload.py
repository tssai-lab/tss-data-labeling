"""离线执行真实上传和接收脚本；SSH替身将远端路径映射到临时目录，不连接服务器。"""

import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


class DeployUploadTests(unittest.TestCase):
    def run_upload(self, mode: str, suffix: str = '.tar.gz', destination: str | None = None,
                   existing: bool = False) -> dict:
        script = Path(__file__).resolve().with_name('upload_release.sh')
        remote = destination or '/var/tmp/tss-labeling-' + 'a' * 40 + '-123-1' + suffix
        payload = bytes(range(256)) * 4096 + b'\nfile content is not shell input\n'
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            received = root / 'received'
            received.mkdir()
            source = root / 'release bundle.tar.gz'
            source.write_bytes(payload)
            log = root / 'calls'
            log.touch()
            target = received / Path(remote).name
            if existing:
                target.write_bytes(b'previous verified file')
            commands = {
                'timeout': '#!/bin/sh\nprintf "timeout %s %s\\n" "$1" "$2" >> "$UPLOAD_TEST_LOG"\nshift 2\nexec "$@"\n',
                'ssh': r'''#!/usr/bin/env python3
import json, os, shlex, sys
from pathlib import Path
with open(os.environ['UPLOAD_TEST_LOG'], 'a') as log:
    log.write('ssh ' + json.dumps(sys.argv[1:]) + '\n')
assert sys.argv[1:3] == ['-T', 'labeling-target']
mode = os.environ['UPLOAD_TEST_MODE']
marker = Path(os.environ['UPLOAD_TEST_MARKER'])
if mode == 'timeout':
    sys.exit(124)
if mode == 'transient' and not marker.exists():
    marker.touch()
    sys.exit(255)
command = shlex.split(sys.argv[-1])
assert command[:2] == ['bash', '-c'] and command[3] == '--' and len(command) == 7
# 仅替换远端文件位置；执行生产脚本构造的同一接收程序和参数。
command[4] = str(Path(os.environ['UPLOAD_TEST_RECEIVED']) / Path(command[4]).name)
if mode == 'tamper':
    command[6] = '0' * 64
if mode == 'truncate':
    os.read(0, 1)
os.execvp(command[0], command)
''',
            }
            for name, body in commands.items():
                executable = root / name
                executable.write_text(body)
                executable.chmod(0o700)
            result = subprocess.run(['bash', str(script), str(source), remote, '300s'],
                env={**os.environ, 'PATH': str(root) + os.pathsep + os.environ['PATH'],
                     'UPLOAD_TEST_LOG': str(log), 'UPLOAD_TEST_MARKER': str(root / 'retried'),
                     'UPLOAD_TEST_MODE': mode, 'UPLOAD_TEST_RECEIVED': str(received)},
                capture_output=True, text=True, timeout=10)
            return {'result': result, 'calls': log.read_text().splitlines(),
                    'content': target.read_bytes() if target.is_file() else None,
                    'payload': payload, 'partial': list(received.glob('*.part.*'))}

    def test_transient_transfer_failure_retries_and_preserves_binary_content(self) -> None:
        observed = self.run_upload('transient')
        result, calls = observed['result'], observed['calls']
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertEqual(2, calls.count('timeout --kill-after=10s 300s'))
        self.assertEqual(2, sum(line.startswith('ssh ') for line in calls))
        self.assertEqual(observed['payload'], observed['content'])
        self.assertIn('上传完成', result.stdout)
        self.assertFalse(observed['partial'])

    def test_repeated_timeout_stops_after_two_attempts(self) -> None:
        observed = self.run_upload('timeout')
        self.assertEqual(124, observed['result'].returncode)
        self.assertEqual(4, len(observed['calls']))
        self.assertIn('上传超时', observed['result'].stderr)
        self.assertNotIn('上传完成', observed['result'].stdout)
        self.assertIsNone(observed['content'])

    def test_digest_mismatch_keeps_previous_file_and_cleans_only_partial_files(self) -> None:
        observed = self.run_upload('tamper', existing=True)
        self.assertNotEqual(0, observed['result'].returncode)
        self.assertEqual(b'previous verified file', observed['content'])
        self.assertFalse(observed['partial'])
        self.assertNotIn('上传完成', observed['result'].stdout)

    def test_truncated_stream_reports_expected_and_actual_sizes(self) -> None:
        observed = self.run_upload('truncate', existing=True)
        self.assertNotEqual(0, observed['result'].returncode)
        self.assertIn('接收不完整', observed['result'].stderr)
        self.assertEqual(b'previous verified file', observed['content'])
        self.assertFalse(observed['partial'])

    def test_helper_file_also_uses_verified_atomic_transfer(self) -> None:
        observed = self.run_upload('success', suffix='-tool.py')
        self.assertEqual(0, observed['result'].returncode, observed['result'].stderr)
        self.assertEqual(observed['payload'], observed['content'])
        self.assertFalse(observed['partial'])

    def test_unexpected_or_shell_injected_destination_never_calls_ssh(self) -> None:
        for destination in ['/opt/tss-labeling-service/service.jar', '/var/tmp/../tmp/release.tar.gz',
                            "/var/tmp/tss-labeling-';false;'", '/var/tmp/unexpected.tar.gz']:
            with self.subTest(destination=destination):
                observed = self.run_upload('success', destination=destination)
                self.assertEqual(64, observed['result'].returncode)
                self.assertEqual([], observed['calls'])


if __name__ == '__main__':
    unittest.main()
