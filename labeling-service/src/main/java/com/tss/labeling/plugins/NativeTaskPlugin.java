package com.tss.labeling.plugins;
import com.fasterxml.jackson.databind.JsonNode;
import com.tss.labeling.common.WorkflowStore;
import com.tss.labeling.imports.ArchiveParser;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import static com.tss.labeling.common.WorkflowStore.error;

/** 原生任务插件基类，复用数据大类的归档解析和授权输入读取。 */
public class NativeTaskPlugin implements TaskPlugin {
    private final Descriptor descriptor;
    private final TaskCategoryPlugin category;
    private final WorkflowStore s;
    private final String categoryId;
    private final String categoryVersion;
    /** 兼容仍传入旧校验器参数的调用；原生结果由具体插件自行校验。 */
    @Deprecated
    public NativeTaskPlugin(Descriptor descriptor,TaskCategoryRegistry categories,WorkflowStore s,Object ignoredLegacyValidator) {
        this(descriptor,categories,s);
    }
    protected NativeTaskPlugin(Descriptor descriptor,TaskCategoryRegistry categories,WorkflowStore s) {
        this(descriptor,categories,s,"time-series","1.0.0");
    }
    protected NativeTaskPlugin(Descriptor descriptor,TaskCategoryRegistry categories,WorkflowStore s,
            String categoryId,String categoryVersion) {
        this.descriptor=descriptor;this.categoryId=categoryId;this.categoryVersion=categoryVersion;
        this.category=categories.resolve(categoryId,categoryVersion);this.s=s;
    }
    public Descriptor descriptor() { return descriptor; }
    public String categoryId() { return categoryId; }
    public String categoryVersion() { return categoryVersion; }
    public ArchiveParser.ParsedArchive parseArchive(UUID batch,UUID project) throws IOException { return category.parseArchive(batch,descriptor.taskType()); }
    public JsonNode readInput(UUID project,UUID sample,String path) { return category.readInput(project,sample,path); }
    public void validateResult(UUID spec,UUID sample,Set<String> labels,JsonNode result,boolean done) {
        throw error(422,"UNSUPPORTED_NATIVE_RESULT","原生插件必须实现自己的结果校验器");
    }
    public Set<String> exportFormats() { return Set.of(descriptor.id()+"-jsonl-zip"); }
    public ExportData export(String format,List<Map<String,Object>> rows) {
        if (!exportFormats().contains(format)) throw error(422,"UNSUPPORTED_EXPORT_FORMAT","插件不支持该导出格式");
        // 按行编码，避免全量导出同时保留完整UTF-16字符串及UTF-8副本。
        var lines = new ByteArrayOutputStream();
        for (var row : rows) {
            lines.writeBytes(s.write(row).getBytes(StandardCharsets.UTF_8));
            lines.write('\n');
        }
        return new ExportData("results.jsonl", lines.toByteArray());
    }
}
