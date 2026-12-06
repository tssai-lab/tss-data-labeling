-- Platform-shared presets from the versioned examples. Existing records are preserved.

INSERT INTO business_template(id,name,task_type,template_id,template_version,configuration)
VALUES ('17e8c68e-fd33-5ad6-9b4c-fa8dd45e8a56','客户信息识别','STRUCTURED','structured-entity-extraction','1.0.0','{"labels":[{"id":"customer_name","name":"客户姓名"},{"id":"company_name","name":"公司名称"},{"id":"address","name":"联系地址"},{"id":"phone","name":"联系电话"},{"id":"email","name":"电子邮箱"}],"instructions":"识别客户记录中明确出现的客户姓名、公司名称、联系地址、联系电话和电子邮箱。在文本字段中选择对应片段并指定实体类别；只选信息内容，不含“姓名：”等字段提示、分隔符或无关标点。仅标注原文明确提供的信息，不推断或补写缺失信息，不修改原始记录。同一字段可标记多个实体。没有可标注目标时按项目空结果规则处理；本预设默认关闭空结果完成，负责人可在设置中调整。","completion":{"allowEmpty":false},"entityLabels":[{"id":"customer_name","name":"客户姓名"},{"id":"company_name","name":"公司名称"},{"id":"address","name":"联系地址"},{"id":"phone","name":"联系电话"},{"id":"email","name":"电子邮箱"}]}'::jsonb)
ON CONFLICT (id) DO NOTHING;

INSERT INTO business_template(id,name,task_type,template_id,template_version,configuration)
VALUES ('d1fde58b-ae17-5b55-94d8-be453e014587','人员任职关系','SEMI_STRUCTURED','semi-structured-relation-annotation','1.0.0','{"labels":[{"id":"works_for","name":"任职于"}],"instructions":"根据文档明确陈述的任职信息，标记“人员 → 任职于 → 组织”的有向关系。可直接选择人员姓名字段与组织名称字段作为端点，也可先在文本中标记人员、组织实体，再连接实体。关系起点是人员，终点是其任职组织；不要反向连接。仅有名称同时出现、客户往来、求职意向等不能作为任职依据，不推断或补写关系。本预设用于文档所描述时点的明确任职关系；离职或历史任职按项目说明另行处理。没有可确认关系时按项目空结果规则处理；本预设默认关闭空结果完成，负责人可在设置中调整。","completion":{"allowEmpty":false},"entityLabels":[{"id":"person","name":"人员"},{"id":"organization","name":"组织"}]}'::jsonb)
ON CONFLICT (id) DO NOTHING;
