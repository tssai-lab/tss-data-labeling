-- CSV 字段配置保存在原文件元数据中，仅开放该列的更新权限。
GRANT UPDATE (metadata) ON input_resource TO tss_labeling_app;
