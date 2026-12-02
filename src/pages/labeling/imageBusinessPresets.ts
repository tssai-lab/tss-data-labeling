export type ImageBusinessPreset = {
  id: string;
  name: string;
  taskType: 'IMAGE_CLASSIFICATION' | 'IMAGE_MULTILABEL';
  labels: { id: string; name: string }[];
  instructions: string;
};

// 业务模板只预填项目规范，标注控件和结果契约仍由任务插件决定。
export const imageBusinessPresets: ImageBusinessPreset[] = [
  {
    id: 'bearing-quality',
    name: '轴承外观合格检测',
    taskType: 'IMAGE_CLASSIFICATION',
    labels: [
      { id: 'qualified', name: '合格' },
      { id: 'unqualified', name: '不合格' },
    ],
    instructions: '检查图片中的轴承外观。存在清晰可见的裂纹、破损、锈蚀或明显变形时选择“不合格”，否则选择“合格”。请结合项目实际验收标准修改本说明。',
  },
  {
    id: 'helmet-use',
    name: '安全帽佩戴判断',
    taskType: 'IMAGE_CLASSIFICATION',
    labels: [
      { id: 'helmet-worn', name: '已佩戴' },
      { id: 'helmet-not-worn', name: '未佩戴' },
      { id: 'helmet-unclear', name: '无法判断' },
    ],
    instructions: '判断图片中的目标人员是否正确佩戴安全帽。目标不清晰或遮挡严重时选择“无法判断”。多人图片的判定口径请按项目要求补充。',
  },
  {
    id: 'component-defects',
    name: '零件外观缺陷类型',
    taskType: 'IMAGE_MULTILABEL',
    labels: [
      { id: 'scratch', name: '划痕' },
      { id: 'crack', name: '裂纹' },
      { id: 'stain', name: '污渍' },
      { id: 'deformation', name: '变形' },
    ],
    instructions: '检查整张图片中的零件，可同时选择多个实际可见的缺陷类型。当前多标签分类至少需要选择一个标签；如需表示无缺陷，请自行添加“无缺陷”标签并写明互斥规则。',
  },
  {
    id: 'site-elements',
    name: '现场图像要素识别',
    taskType: 'IMAGE_MULTILABEL',
    labels: [
      { id: 'person', name: '人员' },
      { id: 'vehicle', name: '车辆' },
      { id: 'equipment', name: '设备' },
      { id: 'building', name: '建筑' },
    ],
    instructions: '选择图片中实际出现的所有要素。当前多标签分类至少需要选择一个标签；空场景的处理方式请按项目要求补充。',
  },
];
