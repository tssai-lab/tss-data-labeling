// 随平台发布的可信声明，不加载远程代码或 Schema。
export const taskCategoryPlugins = Object.freeze([
  Object.freeze({
    categoryId: 'image',
    categoryVersion: '1.0.0',
    name: '图像标注',
    inputFormat: 'image',
    inputSchemaId: 'image-classification-input@1.0.0',
  }),
  Object.freeze({
    categoryId: 'time-series',
    categoryVersion: '2.0.0',
    name: '时序标注',
    inputFormat: 'time-series-window-input-v2',
    inputSchemaId: 'time-series-window-input@2.0.0',
  }),
  Object.freeze({
    categoryId: 'structured',
    categoryVersion: '1.0.0',
    name: '结构化标注',
    inputFormat: 'structured-record-input-v1',
    inputSchemaId: 'structured-record-input@1.0.0',
  }),
  Object.freeze({
    categoryId: 'semi-structured',
    categoryVersion: '1.0.0',
    name: '半结构化标注',
    inputFormat: 'semi-structured-document-input-v1',
    inputSchemaId: 'semi-structured-document-input@1.0.0',
  }),
]);
const builtInTemplates = [
  Object.freeze({
    id: 'image-classification',
    version: '1.0.0',
    categoryId: 'image',
    categoryVersion: '1.0.0',
    projectCreation: true,
    name: '整图单标签分类',
    taskType: 'IMAGE_CLASSIFICATION',
    inputFormat: 'image',
    inputSchemaId: 'image-classification-input@1.0.0',
    resultSchemaId: 'image-classification-result@1.0.0',
    resultFormat: 'image-classification-v1',
    editorKey: 'image-classification-editor',
    enabled: true,
  }),
  Object.freeze({
    id: 'image-multilabel',
    version: '1.0.0',
    categoryId: 'image',
    categoryVersion: '1.0.0',
    // 保留插件解析和既有任务编辑支持，暂不向新建项目界面展示。
    projectCreation: false,
    name: '整图多标签分类',
    taskType: 'IMAGE_MULTILABEL',
    inputFormat: 'image',
    inputSchemaId: 'image-classification-input@1.0.0',
    resultSchemaId: 'image-multilabel-result@1.0.0',
    resultFormat: 'image-multilabel-v1',
    editorKey: 'image-multilabel-editor',
    enabled: true,
  }),
];
export function createTaskPluginRegistry(definitions) {
  const keys = new Set();
  const templates = Object.freeze(
    definitions.map((definition) => {
      for (const key of [
        'id',
        'version',
        'name',
        'taskType',
        'editorKey',
        'inputFormat',
        'resultFormat',
        'inputSchemaId',
        'resultSchemaId',
      ]) {
        if (typeof definition[key] !== 'string' || !definition[key])
          throw new Error(`插件缺少字段：${key}`);
      }
      const key = `${definition.id}@${definition.version}`;
      if (keys.has(key)) throw new Error(`插件重复注册：${key}`);
      keys.add(key);
      return Object.freeze({ ...definition });
    }),
  );

  function resolve(binding = {}, { preview = false } = {}) {
    const legacy = !binding.templateId && !binding.templateVersion;
    const template = templates.find(
      (t) =>
        t.id === (legacy ? 'image-classification' : binding.templateId) &&
        t.version === (legacy ? '1.0.0' : binding.templateVersion),
    );
    const fail = (code, message) => {
      const error = new Error(message);
      error.code = code;
      throw error;
    };
    if (!template)
      fail(
        'TEMPLATE_UNAVAILABLE',
        '未安装该历史模板版本，请联系管理员恢复对应读取器',
      );
    for (const key of [
      'taskType',
      'editorKey',
      'inputFormat',
      'resultFormat',
      'inputSchemaId',
      'resultSchemaId',
      'categoryId',
      'categoryVersion',
    ])
      if (binding[key] && binding[key] !== template[key])
        fail(
          'TEMPLATE_MISMATCH',
          '任务模板、输入、结果或编辑器版本不匹配，已停止编辑',
        );
    if (!template.enabled && !preview)
      fail('TEMPLATE_UNSUPPORTED', '该模板当前未启用');
    return template;
  }
  return Object.freeze({ templates, resolve });
}
const nativeTemplates = [
  {
    id: 'time-series-window',
    name: '时序窗口标注',
    taskType: 'TIME_SERIES',
    inputSchemaId: 'time-series-window-input@2.0.0',
    resultSchemaId: 'time-series-window-result@2.0.0',
    categoryId: 'time-series',
    categoryVersion: '2.0.0',
    resultFormat: 'time-series-window-v2',
    editorKey: 'time-series-window-editor',
    projectCreation: true,
  },
  {
    id: 'structured-range-annotation',
    name: '结构化范围标注',
    taskType: 'STRUCTURED',
    inputSchemaId: 'structured-record-input@1.0.0',
    resultSchemaId: 'structured-range-result@1.0.0',
    categoryId: 'structured',
    categoryVersion: '1.0.0',
    inputFormat: 'structured-record-input-v1',
    resultFormat: 'structured-range-result-v1',
    editorKey: 'structured-range-annotation-editor',
    projectCreation: true,
  },
  {
    id: 'structured-entity-extraction',
    name: '结构化实体抽取',
    taskType: 'STRUCTURED',
    inputSchemaId: 'structured-record-input@1.0.0',
    resultSchemaId: 'structured-entity-result@1.0.0',
    categoryId: 'structured',
    categoryVersion: '1.0.0',
    inputFormat: 'structured-record-input-v1',
    resultFormat: 'structured-entity-result-v1',
    editorKey: 'structured-entity-extraction-editor',
    projectCreation: false,
  },
  {
    id: 'semi-structured-relation-annotation',
    name: '半结构化关系标注',
    taskType: 'SEMI_STRUCTURED',
    inputSchemaId: 'semi-structured-document-input@1.0.0',
    resultSchemaId: 'semi-structured-relation-result@1.0.0',
    categoryId: 'semi-structured',
    categoryVersion: '1.0.0',
    inputFormat: 'semi-structured-document-input-v1',
    resultFormat: 'semi-structured-relation-result-v1',
    editorKey: 'semi-structured-relation-annotation-editor',
    projectCreation: true,
  },
].map((item) => ({
  ...item,
  version:
    item.version || (item.id === 'time-series-window' ? '2.0.0' : '1.0.0'),
  inputFormat: item.inputFormat || 'time-series-window-input-v2',
  enabled: true,
}));
const registry = createTaskPluginRegistry([
  ...builtInTemplates,
  ...nativeTemplates,
]);
export const taskTemplates = registry.templates;
export const resolveTaskTemplate = registry.resolve;

export function taskTypeFilterKey(taskType) {
  if (taskType === 'IMAGE_CLASSIFICATION' || taskType === 'IMAGE_MULTILABEL')
    return 'IMAGE';
  if (taskType === 'TIME_SERIES' || taskType === 'TIMESERIES_ANNOTATION')
    return 'TIME_SERIES';
  if (taskType === 'STRUCTURED') return 'STRUCTURED';
  if (taskType === 'SEMI_STRUCTURED') return 'SEMI_STRUCTURED';
  return taskType;
}

export function availableTaskPlugins(catalogue) {
  return catalogue.map((registered) => {
    let installed = false;
    let reason = '';
    try {
      resolveTaskTemplate(registered);
      installed = true;
    } catch (error) {
      reason = error.message;
    }
    const contracts = registered.capabilityContracts;
    const missingCapabilities = Array.isArray(contracts)
      ? contracts
          .filter(
            (capability) =>
              capability.required && capability.status !== 'READY',
          )
          .map((capability) => capability.name || capability.id)
      : [];
    const ready = Array.isArray(contracts)
      ? contracts.some((capability) => capability.required) &&
        missingCapabilities.length === 0
      : [
          'importer',
          'inputReader',
          'resultValidator',
          'completion',
          'exporter',
        ].every((key) => registered.capabilities?.[key] === true);
    if (!reason && !registered.capabilities)
      reason = '后端插件目录缺少能力信息，请更新标注后端后重试';
    else if (!reason && (!registered.enabled || !ready))
      reason = missingCapabilities.length
        ? `缺少必要能力：${missingCapabilities.join('、')}`
        : '插件未启用或必要能力未就绪';
    return {
      ...registered,
      key: `${registered.templateId}@${registered.templateVersion}`,
      name: registered.name || registered.templateId,
      installed,
      enabled: registered.enabled === true && ready && installed,
      unavailableReason: reason,
    };
  });
}

// 项目先选数据类别，再选实际编辑和校验该数据的插件。
export function availableProjectTypes(catalogue, categories = []) {
  const plugins = availableTaskPlugins(catalogue);
  return taskTemplates
    .filter((template) => template.projectCreation === true)
    .map((template) => {
      const plugin = plugins.find(
        (item) =>
          item.templateId === template.id &&
          item.templateVersion === template.version,
      );
      const enabled = !!plugin?.enabled && plugin.creationAvailable !== false;
      const categoryTemplateId =
        plugin?.categoryId || template.categoryId || template.id;
      const category = taskCategoryPlugins.find(
        (item) =>
          item.categoryId === categoryTemplateId &&
          item.categoryVersion === template.categoryVersion,
      );
      const installedCategory =
        !template.categoryId ||
        categories.some(
          (item) =>
            item.categoryId === category?.categoryId &&
            item.categoryVersion === category.categoryVersion &&
            item.inputFormat === category.inputFormat &&
            item.inputSchemaId === category.inputSchemaId &&
            item.enabled === true,
        );
      const categoryMatches =
        !template.categoryId ||
        (plugin?.categoryId === category?.categoryId &&
          plugin?.categoryVersion === category?.categoryVersion);
      return {
        templateId: template.id,
        templateVersion: template.version,
        taskType: template.taskType,
        key: `${template.id}@${template.version}`,
        installed: false,
        ...plugin,
        name: template.name,
        categoryTemplateId,
        enabled: enabled && installedCategory && categoryMatches,
        unavailableReason:
          !installedCategory || !categoryMatches
            ? '数据大类插件未安装或版本、输入契约不匹配'
            : enabled
              ? ''
              : plugin?.unavailableReason ||
                '服务器尚未开放此任务类型，请检查标注服务版本和启用状态',
        description:
          categoryTemplateId === 'image'
            ? template.taskType === 'IMAGE_MULTILABEL'
              ? '为每张图片选择一个或多个分类标签；创建后配置标签和标注说明。'
              : '为每张图片选择一个分类标签；创建后配置标签和标注说明。'
            : categoryTemplateId === 'time-series'
              ? '创建后配置窗口标签和说明；能耗、温度等时间序列使用同一时序窗口编辑器。'
              : categoryTemplateId === 'structured'
                ? '导入 CSV、XLSX 或 Parquet 表格，按行分发任务，对整行、多个字段或单元格打标签。'
                : '导入 JSON、JSONL、XML 或 YAML 文档，标记字段、实体之间的关系。',
      };
    });
}

export function assertClassificationWork(work) {
  const base = resolveTaskTemplate(work.specification || {});
  if (base.categoryId !== 'image')
    throw new Error('TEMPLATE_MISMATCH：当前工作台只接入图像分类');
  for (const binding of [work, ...(work.items || [])])
    resolveTaskTemplate({
      templateId: base.id,
      templateVersion: base.version,
      ...binding,
    });
  return base;
}
