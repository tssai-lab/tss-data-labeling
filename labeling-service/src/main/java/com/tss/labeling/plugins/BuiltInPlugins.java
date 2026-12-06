package com.tss.labeling.plugins;

import com.tss.labeling.common.WorkflowStore;
import com.tss.labeling.imports.*;
import com.tss.labeling.tasks.TaskTemplates;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** 注册随平台发布的数据大类和标注方式。 */
@Configuration
public class BuiltInPlugins {
    @Bean TaskCategoryPlugin structuredDataCategory(RecordArchiveParser parser, WorkflowStore store) {
        return new RecordDataCategoryPlugin("structured", "1.0.0", "结构化数据", "structured-record-input-v1",
                "structured-record-input@1.0.0", true, parser, store);
    }

    @Bean TaskCategoryPlugin semiStructuredDataCategory(RecordArchiveParser parser, WorkflowStore store) {
        return new RecordDataCategoryPlugin("semi-structured", "1.0.0", "半结构化数据",
                "semi-structured-document-input-v1", "semi-structured-document-input@1.0.0", false, parser, store);
    }

    @Bean TaskCategoryPlugin nativeTimeSeriesDataCategory(ArchiveParser parser, WorkflowStore store, ImportStorage storage) {
        return new NativeTimeSeriesCategoryPlugin(parser, store, storage);
    }

    @Bean TaskPlugin structuredEntityExtractionPlugin(RecordArchiveParser parser, WorkflowStore store,
            RecordDataAdapter adapter, ImportStorage storage, TaskCategoryRegistry categories) {
        var descriptor = descriptor("STRUCTURED", "结构化实体抽取（兼容）", true, false);
        return new RecordDataPlugin(descriptor, parser, store, adapter, storage, categories,
                "structured", "1.0.0", true, false, false);
    }

    @Bean TaskPlugin structuredRangePlugin(RecordArchiveParser parser, WorkflowStore store,
            RecordDataAdapter adapter, ImportStorage storage, TaskCategoryRegistry categories) {
        var descriptor = new TaskPlugin.Descriptor("structured-range-annotation", "1.0.0", "结构化范围标注", "STRUCTURED",
                "structured-record-input-v1", "structured-range-result-v1", "structured-record-input@1.0.0",
                "structured-range-result@1.0.0", "structured-range-annotation-editor", true, true,
                new TaskPlugin.Capabilities(true, true, true, true, true));
        return new RecordDataPlugin(descriptor, parser, store, adapter, storage, categories,
                "structured", "1.0.0", false, false, false);
    }

    @Bean TaskPlugin semiStructuredRelationPlugin(RecordArchiveParser parser, WorkflowStore store,
            RecordDataAdapter adapter, ImportStorage storage, TaskCategoryRegistry categories) {
        var descriptor = descriptor("SEMI_STRUCTURED", "半结构化关系标注", true, true);
        return new RecordDataPlugin(descriptor, parser, store, adapter, storage, categories,
                "semi-structured", "1.0.0", true, true, false);
    }

    static TaskPlugin.Descriptor descriptor(String type, String name) {
        return descriptor(type, name, true, true);
    }

    static TaskPlugin.Descriptor descriptor(String type, String name, boolean enabled, boolean defaultVersion) {
        var binding = TaskTemplates.forType(type);
        return new TaskPlugin.Descriptor((String) binding.get("templateId"), (String) binding.get("templateVersion"), name, type,
                (String) binding.get("inputFormat"), (String) binding.get("resultFormat"),
                (String) binding.get("inputSchemaId"), (String) binding.get("resultSchemaId"),
                (String) binding.get("editorKey"), enabled, defaultVersion,
                new TaskPlugin.Capabilities(true, true, true, true, true));
    }

    @Bean TaskPlugin timeSeriesWindowPlugin(TaskCategoryRegistry categories, WorkflowStore store,
            TimeSeriesWindowImport energyImport, ImportStorage storage) {
        return new TimeSeriesWindowPlugin(categories, store, energyImport, storage);
    }
}
