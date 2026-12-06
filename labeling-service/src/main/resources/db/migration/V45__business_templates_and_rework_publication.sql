CREATE TABLE business_template (
    id uuid PRIMARY KEY,
    name varchar(160) NOT NULL,
    task_type varchar(80) NOT NULL,
    template_id varchar(160) NOT NULL,
    template_version varchar(80) NOT NULL,
    configuration jsonb NOT NULL,
    revision bigint NOT NULL DEFAULT 1,
    enabled boolean NOT NULL DEFAULT true,
    created_by uuid REFERENCES actor(id),
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX ix_business_template_type ON business_template(task_type, enabled);
GRANT SELECT, INSERT, UPDATE ON business_template TO tss_labeling_app;
ALTER TABLE result_selection ADD COLUMN intent varchar(16) NOT NULL DEFAULT 'PUBLISH'
    CHECK (intent IN ('PUBLISH','REWORK'));
ALTER TABLE result_selection_item ADD COLUMN reference_json jsonb;
ALTER TABLE publication_group ADD COLUMN intent varchar(16) NOT NULL DEFAULT 'PUBLISH'
    CHECK (intent IN ('PUBLISH','REWORK'));

-- One-time seeds; never overwrite administrator changes.
INSERT INTO business_template(id,name,task_type,template_id,template_version,configuration) VALUES ('084b7e5d-14d1-8af1-d627-b40447984554','轴承外观合格检测','IMAGE_CLASSIFICATION','image-classification','1.0.0','{"labels":[{"id":"qualified","name":"合格"},{"id":"unqualified","name":"不合格"}],"instructions":"检查图片中的轴承外观。存在清晰可见的裂纹、破损、锈蚀或明显变形时选择“不合格”，否则选择“合格”。请结合项目实际验收标准修改本说明。","completion":{"allowEmpty":false}}'::jsonb) ON CONFLICT (id) DO NOTHING;
INSERT INTO business_template(id,name,task_type,template_id,template_version,configuration) VALUES ('79812594-6f31-3b48-f0d5-c40ee410db08','安全帽佩戴判断','IMAGE_CLASSIFICATION','image-classification','1.0.0','{"labels":[{"id":"helmet-worn","name":"已佩戴"},{"id":"helmet-not-worn","name":"未佩戴"},{"id":"helmet-unclear","name":"无法判断"}],"instructions":"判断图片中的目标人员是否正确佩戴安全帽。目标不清晰或遮挡严重时选择“无法判断”。多人图片的判定口径请按项目要求补充。","completion":{"allowEmpty":false}}'::jsonb) ON CONFLICT (id) DO NOTHING;
INSERT INTO business_template(id,name,task_type,template_id,template_version,configuration) VALUES ('cbbdd423-a739-fd8b-46c3-9682358a92f8','零件外观缺陷类型','IMAGE_MULTILABEL','image-multilabel','1.0.0','{"labels":[{"id":"scratch","name":"划痕"},{"id":"crack","name":"裂纹"},{"id":"stain","name":"污渍"},{"id":"deformation","name":"变形"}],"instructions":"检查整张图片中的零件，可同时选择多个实际可见的缺陷类型。当前多标签分类至少需要选择一个标签；如需表示无缺陷，请自行添加“无缺陷”标签并写明互斥规则。","completion":{"allowEmpty":false}}'::jsonb) ON CONFLICT (id) DO NOTHING;
INSERT INTO business_template(id,name,task_type,template_id,template_version,configuration) VALUES ('3ecac0a0-2b0d-9838-8f4c-745a3aec607d','现场图像要素识别','IMAGE_MULTILABEL','image-multilabel','1.0.0','{"labels":[{"id":"person","name":"人员"},{"id":"vehicle","name":"车辆"},{"id":"equipment","name":"设备"},{"id":"building","name":"建筑"}],"instructions":"选择图片中实际出现的所有要素。当前多标签分类至少需要选择一个标签；空场景的处理方式请按项目要求补充。","completion":{"allowEmpty":false}}'::jsonb) ON CONFLICT (id) DO NOTHING;
INSERT INTO business_template(id,name,task_type,template_id,template_version,configuration) VALUES ('58f54a1e-6ab9-314f-5aaa-7516b44dc1fa','站点日能耗异常标注','TIME_SERIES','time-series-window','2.0.0','{"labels":[{"id":"normal","name":"正常"},{"id":"idle_zero","name":"停运或零能耗"},{"id":"partial_zero","name":"部分时段停运"},{"id":"low_load","name":"低负荷"},{"id":"high_load","name":"高负荷"},{"id":"spike","name":"异常尖峰"},{"id":"dip","name":"异常跌落"},{"id":"missing","name":"数据缺失"},{"id":"meter_fault","name":"疑似计量故障"},{"id":"shift_change","name":"班次切换"},{"id":"holiday","name":"节假日模式"}],"instructions":"以站点的一天为一个样本，查看 24 个小时能耗值和日值，选择整日主标签；尖峰、跌落等可标注时间点或区间，并写明依据。零值、尖峰和节假日均需结合业务背景判断，不能仅凭单日曲线推断；具体阈值由项目负责人确认。","completion":{"allowEmpty":false}}'::jsonb) ON CONFLICT (id) DO NOTHING;
INSERT INTO business_template(id,name,task_type,template_id,template_version,configuration) VALUES ('06e95b9b-062a-d35f-51d9-849dcee278c5','订单数据质量核验','STRUCTURED','structured-range-annotation','1.0.0','{"labels":[{"id":"valid","name":"有效"},{"id":"missing","name":"缺失"},{"id":"format-error","name":"格式错误"},{"id":"business-error","name":"业务异常"}],"instructions":"以一行订单明细为一个样本。可核验整行，也可选择单个或多个字段。必填项为空时标记“缺失”；编号、日期、金额等不符合项目格式时标记“格式错误”；数据格式正确但数量、金额或供需关系不符合约定时标记“业务异常”；核验通过时标记“有效”。整行和字段标注分别保留，不相互覆盖。无法判断时在备注说明依据，不修改原始值。具体格式和业务规则请按项目要求补充。","completion":{"allowEmpty":false}}'::jsonb) ON CONFLICT (id) DO NOTHING;
INSERT INTO business_template(id,name,task_type,template_id,template_version,configuration) VALUES ('fde3138a-2240-c60f-5bb1-d908e206268b','订单与供需关系','SEMI_STRUCTURED','semi-structured-relation-annotation','1.0.0','{"labels":[{"id":"placed-by","name":"下单方"},{"id":"supplied-by","name":"供应方"},{"id":"contains-product","name":"包含商品"}],"instructions":"先定位订单、采购方、供应商和商品字段，可在树形字段或原文中标记实体。关系方向为：订单→采购方“下单方”，订单→供应商“供应方”，订单→商品“包含商品”。同一订单涉及多个商品时逐条建立关系。端点可使用明确的字段或已标记实体；不根据缺失信息推断关系。完成前核对关系方向与端点，无法判断时写明备注。","completion":{"allowEmpty":false},"entityLabels":[{"id":"buyer","name":"采购方"},{"id":"supplier","name":"供应商"},{"id":"product","name":"商品"},{"id":"order","name":"订单"}]}'::jsonb) ON CONFLICT (id) DO NOTHING;
