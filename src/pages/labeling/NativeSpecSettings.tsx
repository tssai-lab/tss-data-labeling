import { Alert } from 'antd';
import type {
  NativeProject,
  NativeSample,
  NativeSpec,
} from '@/services/nativeLabeling';
import { isLegacyProjectSpec } from '@/services/projectCompatibility.mjs';
import LegacyProjectSettings from './LegacyProjectSettings';
import RecordDataSpecSettings from './RecordDataSpecSettings';
import TimeSeriesWindowSpecSettings from './TimeSeriesWindowSpecSettings';

type Props = {
  project: NativeProject;
  samples: NativeSample[];
  version?: NativeSpec;
  specVersions: NativeSpec[];
  onVersionChange: (specVersionId: string) => void;
  refresh: (specId?: string) => void;
  onGuard: (guard: () => boolean) => void;
};

export default function NativeSpecSettings(props: Props) {
  const templateId = props.version?.templateId || props.project.templateId;
  if (
    props.version?.schemaVersion === 'label-studio-v1' ||
    (props.project.hasDisabledLegacySpec && props.specVersions.length === 0)
  ) {
    return (
      <Alert
        showIcon
        type="warning"
        message="历史规范已停用"
        description="该项目只有已停用的 Label Studio XML 规范，不能继续配置、发布或标注。历史记录仍保留在数据库中；请新建项目并选择平台原生标注方式。"
      />
    );
  }

  if (templateId === 'time-series-window') {
    return <TimeSeriesWindowSpecSettings {...props} />;
  }

  if (
    [
      'structured-range-annotation',
      'structured-entity-extraction',
      'semi-structured-relation-annotation',
    ].includes(templateId || '')
  ) {
    return <RecordDataSpecSettings {...props} />;
  }

  if (
    isLegacyProjectSpec(props.version, props.project.taskType) ||
    (!props.version &&
      [
        'IMAGE_CLASSIFICATION',
        'IMAGE_MULTILABEL',
        'TIME_SERIES',
        'TIMESERIES_ANNOTATION',
      ].includes(props.project.taskType))
  ) {
    return <LegacyProjectSettings {...props} />;
  }

  return (
    <Alert
      showIcon
      type="info"
      message="该标注方式尚无平台原生规范编辑器"
      description="该项目绑定的插件版本没有可用的原生规范编辑器。历史 Label Studio 规范已停用，请新建项目并选择已启用的平台标注插件。"
    />
  );
}
