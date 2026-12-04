import assert from 'node:assert/strict';
import test from 'node:test';
import { renderHooks } from '../../../scripts/qa/render-hook-component.mjs';

test('Label Studio historical specs show a read-only migration warning', () => {
  const runtime = renderHooks(
    new URL('./NativeSpecSettings.tsx', import.meta.url),
    {
      project: { projectId: 'legacy-project', taskType: 'IMAGE_CLASSIFICATION', hasDisabledLegacySpec: true },
      samples: [],
      specVersions: [],
      onVersionChange() {},
      refresh() {},
      onGuard() {},
    },
    {
      antd: { Alert: 'Alert' },
      '@/services/projectCompatibility.mjs': { isLegacyProjectSpec: () => false },
      './LegacyProjectSettings': { default: 'LegacyProjectSettings' },
      './RecordDataSpecSettings': { default: 'RecordDataSpecSettings' },
      './TimeSeriesWindowSpecSettings': { default: 'TimeSeriesWindowSpecSettings' },
    },
  );

  runtime.render();
  const warning = runtime.nodes('Alert')[0];
  assert.equal(warning.props.message, '历史规范已停用');
  assert.match(warning.props.description, /不能继续配置、发布或标注/);
  assert.match(warning.props.description, /历史记录仍保留在数据库中/);
  assert.match(warning.props.description, /请新建项目/);
  assert.equal(runtime.nodes('LegacyProjectSettings').length, 0);
  runtime.dispose();
});
