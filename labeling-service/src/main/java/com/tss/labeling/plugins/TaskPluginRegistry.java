package com.tss.labeling.plugins;

import static com.tss.labeling.common.WorkflowStore.error;
import org.springframework.stereotype.Component;
import java.util.*;

@Component
public class TaskPluginRegistry {
    private final Map<String, TaskPlugin> versions = new LinkedHashMap<>();
    private final Map<String, TaskPlugin> defaults = new LinkedHashMap<>();
    private final TaskCapabilityRegistry capabilities;
    private final TaskCategoryRegistry categories;

    @org.springframework.beans.factory.annotation.Autowired
    public TaskPluginRegistry(List<TaskPlugin> plugins, TaskCapabilityRegistry capabilities, TaskCategoryRegistry categories) {
        this.capabilities = capabilities;
        this.categories = categories;
        for (TaskPlugin plugin : plugins) {
            var d = plugin.descriptor();
            if (plugin.categoryId() != null) {
                if (plugin.categoryVersion() == null)
                    throw new IllegalStateException("标注插件未声明数据大类版本：" + d.id());
                var category = categories.resolve(plugin.categoryId(), plugin.categoryVersion()).descriptor();
                if (!category.inputFormat().equals(d.inputFormat()) || !category.inputSchemaId().equals(d.inputSchemaId()))
                    throw new IllegalStateException("标注插件与数据大类输入契约不一致：" + d.id());
            }
            if (versions.putIfAbsent(d.id() + "@" + d.version(), plugin) != null)
                throw new IllegalStateException("插件重复注册：" + d.id() + "@" + d.version());
            if (d.defaultVersion() && defaults.putIfAbsent(d.taskType(), plugin) != null)
                throw new IllegalStateException("同一任务类型存在多个默认插件：" + d.taskType());
            if (d.capabilities().exporter() && plugin.exportFormats().isEmpty())
                throw new IllegalStateException("插件声明了导出能力但未登记格式：" + d.id());
        }
        if (versions.isEmpty()) throw new IllegalStateException("至少需要注册一个任务插件");
    }

    public TaskPluginRegistry(List<TaskPlugin> plugins) {
        this(plugins, new TaskCapabilityRegistry(), new TaskCategoryRegistry(List.of(
                new ImageCategoryPlugin(null, null), new NativeTimeSeriesCategoryPlugin(null, null, null),
                new RecordDataCategoryPlugin("structured", "1.0.0", "结构化数据", "structured-record-input-v1",
                        "structured-record-input@1.0.0", true, null, null),
                new RecordDataCategoryPlugin("semi-structured", "1.0.0", "半结构化数据",
                        "semi-structured-document-input-v1", "semi-structured-document-input@1.0.0",
                        false, null, null))));
    }
    public List<Map<String, Object>> templates() {
        return versions.values().stream().map(plugin -> {
            var d = plugin.descriptor();
            var view = new LinkedHashMap<>(d.binding());
            var capabilityList = capabilities.describe(d.capabilities());
            view.put("name", d.name()); view.put("enabled", d.enabled() && capabilities.ready(d.capabilities()) && categoryReady(plugin));
            view.put("capabilities", d.capabilities());
            view.put("capabilityContracts", capabilityList);
            view.put("schemaDigest", d.digest());
            view.put("defaultVersion", d.defaultVersion()); view.put("exportFormats", plugin.exportFormats());
            if (plugin.categoryId() != null) {
                view.put("categoryId", plugin.categoryId());
                view.put("categoryVersion", plugin.categoryVersion());
            }
            view.put("creationAvailable", d.enabled() && capabilities.ready(d.capabilities()) && categoryReady(plugin));
            return (Map<String, Object>) view;
        }).toList();
    }
    public TaskPlugin resolve(String taskType, String id, String version) {
        TaskPlugin plugin;
        if (id == null && version == null) plugin = defaults.get(taskType);
        else {
            if (id == null || version == null) throw error(422, "TEMPLATE_MISMATCH", "插件 ID 和版本必须同时指定");
            plugin = versions.get(id + "@" + version);
        }
        if (plugin == null) throw error(422, "TEMPLATE_UNAVAILABLE", "插件版本未安装，禁止回退到其他版本");
        if (!plugin.descriptor().taskType().equals(taskType)) throw error(422, "TEMPLATE_MISMATCH", "插件与任务类型不匹配");
        return plugin;
    }
    public TaskPlugin forCreation(String taskType, String id, String version) {
        var plugin = resolve(taskType, id, version);
        return writable(plugin);
    }
    public TaskPlugin forNewProject(String taskType, String id, String version) {
        return forCreation(taskType, id, version);
    }
    private boolean categoryReady(TaskPlugin plugin) {
        return plugin.categoryId() == null || categories.resolve(plugin.categoryId(), plugin.categoryVersion()).descriptor().enabled();
    }
    public TaskPlugin writable(TaskPlugin plugin) {
        if (!plugin.descriptor().enabled() || !capabilities.ready(plugin.descriptor().capabilities()) || !categoryReady(plugin))
            throw error(422, "TEMPLATE_UNSUPPORTED", "插件尚未启用或必要能力未就绪");
        return plugin;
    }
    public TaskPlugin frozen(Map<String, Object> spec) {
        Object schemaVersion = value(spec, "schema_version", "schemaVersion");
        if ("label-studio-v1".equals(schemaVersion))
            throw error(410, "LEGACY_SPEC_UNAVAILABLE", "该历史标注规范已停用，请使用平台原生标注方式");
        var plugin = resolve((String)value(spec, "task_type", "taskType"),
                (String)value(spec, "template_id", "templateId"),
                (String)value(spec, "template_version", "templateVersion"));
        var d = plugin.descriptor();
        for (var entry : Map.of("input_schema_id", d.inputSchemaId(), "result_schema_id", d.resultSchemaId(), "schema_digest", d.digest()).entrySet()) {
            Object frozen = value(spec, entry.getKey(), switch (entry.getKey()) {
                case "input_schema_id" -> "inputSchemaId";
                case "result_schema_id" -> "resultSchemaId";
                default -> "schemaDigest";
            });
            if (frozen != null && !entry.getValue().equals(frozen.toString().trim()))
                throw error(422, "TEMPLATE_MISMATCH", "冻结插件契约不一致，禁止重新解释历史数据");
        }
        return plugin;
    }

    private Object value(Map<String, Object> source, String snakeCase, String camelCase) {
        return source.containsKey(snakeCase) ? source.get(snakeCase) : source.get(camelCase);
    }
}
