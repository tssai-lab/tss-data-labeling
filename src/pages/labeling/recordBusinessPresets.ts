import type { BusinessPreset } from './SpecSettingsFrame';
export const orderQualityPreset: Pick<
  BusinessPreset,
  'id' | 'name' | 'labels' | 'instructions' | 'entityLabels'
> = {
  id: 'order-quality',
  name: '订单数据质量核验',
  labels: [
    { id: 'valid', name: '有效' },
    { id: 'missing', name: '缺失' },
    { id: 'format-error', name: '格式错误' },
    { id: 'business-error', name: '业务异常' },
  ],
  instructions:
    '以一行订单明细为一个样本。可核验整行，也可选择单个或多个字段。必填项为空时标记“缺失”；编号、日期、金额等不符合项目格式时标记“格式错误”；数据格式正确但数量、金额或供需关系不符合约定时标记“业务异常”；核验通过时标记“有效”。整行和字段标注分别保留，不相互覆盖。无法判断时在备注说明依据，不修改原始值。具体格式和业务规则请按项目要求补充。',
};
export const supplyRelationPreset: Pick<
  BusinessPreset,
  'id' | 'name' | 'labels' | 'instructions' | 'entityLabels'
> = {
  id: 'order-supply-relations',
  name: '订单与供需关系',
  entityLabels: [
    { id: 'buyer', name: '采购方' },
    { id: 'supplier', name: '供应商' },
    { id: 'product', name: '商品' },
    { id: 'order', name: '订单' },
  ],
  labels: [
    { id: 'placed-by', name: '下单方' },
    { id: 'supplied-by', name: '供应方' },
    { id: 'contains-product', name: '包含商品' },
  ],
  instructions:
    '先定位订单、采购方、供应商和商品字段，可在树形字段或原文中标记实体。关系方向为：订单→采购方“下单方”，订单→供应商“供应方”，订单→商品“包含商品”。同一订单涉及多个商品时逐条建立关系。端点可使用明确的字段或已标记实体；不根据缺失信息推断关系。完成前核对关系方向与端点，无法判断时写明备注。',
};
