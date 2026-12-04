package com.tss.labeling.plugins;

import static com.tss.labeling.common.WorkflowStore.error;
import org.springframework.stereotype.Component;
import java.util.*;

@Component
public class TaskCategoryRegistry {
    private final Map<String, TaskCategoryPlugin> versions = new LinkedHashMap<>();

    public TaskCategoryRegistry(List<TaskCategoryPlugin> plugins) {
        for (var plugin : plugins) {
            var descriptor = plugin.descriptor();
            if (List.of(descriptor.id(), descriptor.version(), descriptor.name(), descriptor.inputFormat(), descriptor.inputSchemaId())
                    .stream().anyMatch(value -> value == null || value.isBlank()))
                throw new IllegalStateException("数据大类插件声明不完整");
            if (versions.putIfAbsent(descriptor.id() + "@" + descriptor.version(), plugin) != null)
                throw new IllegalStateException("数据大类插件重复注册：" + descriptor.id() + "@" + descriptor.version());
        }
    }

    public TaskCategoryPlugin resolve(String id, String version) {
        var plugin = versions.get(id + "@" + version);
        if (plugin == null) throw error(422, "CATEGORY_PLUGIN_UNAVAILABLE", "数据大类插件版本未安装");
        return plugin;
    }

    public List<Map<String, Object>> templates() {
        return versions.values().stream().map(plugin -> {
            var descriptor = plugin.descriptor();
            Map<String, Object> view = new LinkedHashMap<>();
            view.put("categoryId", descriptor.id());
            view.put("categoryVersion", descriptor.version());
            view.put("name", descriptor.name());
            view.put("inputFormat", descriptor.inputFormat());
            view.put("inputSchemaId", descriptor.inputSchemaId());
            view.put("enabled", descriptor.enabled());
            return view;
        }).toList();
    }
}
