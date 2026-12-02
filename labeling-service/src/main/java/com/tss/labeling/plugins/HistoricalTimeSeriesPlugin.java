package com.tss.labeling.plugins;

import com.tss.labeling.common.WorkflowStore;
import com.tss.labeling.imports.ArchiveParser;
import com.tss.labeling.imports.ImportStorage;
import com.tss.labeling.ls.NativeResultValidator;
import java.util.UUID;

/** 保留旧通用时序项目的冻结编辑器和结果契约，仅用于历史读取。 */
public final class HistoricalTimeSeriesPlugin extends NativeTaskPlugin implements HistoricalReadOnlyTaskPlugin {
    public HistoricalTimeSeriesPlugin(TaskCategoryRegistry categories, WorkflowStore store,
            NativeResultValidator validator) {
        super(new Descriptor("time-series", "1.0.0", "旧版时序标注（只读）", "TIME_SERIES",
                "label-studio-task-v1", "label-studio-v1", "time-series-input@1.0.0",
                "label-studio-result@1.0.0", "label-studio-editor", false, false,
                new Capabilities(false, true, false, false, false)), categories, store, validator);
    }

    @Override public ArchiveParser.ParsedArchive parseArchive(UUID batch, UUID project) {
        throw new UnsupportedOperationException("历史时序插件只读");
    }
}
