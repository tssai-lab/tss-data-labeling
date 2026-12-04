package com.tss.labeling.plugins;
import com.fasterxml.jackson.databind.JsonNode;
import com.tss.labeling.common.WorkflowStore;
import com.tss.labeling.imports.ArchiveParser;
import com.tss.labeling.ls.NativeResultValidator;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import static com.tss.labeling.common.WorkflowStore.error;

/** 原生任务插件基类，复用数据大类的归档解析和授权输入读取。 */
public class NativeTaskPlugin implements TaskPlugin {
    private final Descriptor descriptor;
    private final TaskCategoryPlugin category;
    private final WorkflowStore s;
    private final NativeResultValidator validator;
    public NativeTaskPlugin(Descriptor descriptor,TaskCategoryRegistry categories,WorkflowStore s,NativeResultValidator validator) {
        this.descriptor=descriptor;this.category=categories.resolve("time-series", "1.0.0");this.s=s;this.validator=validator;
    }
    public Descriptor descriptor() { return descriptor; }
    public String categoryId() { return "time-series"; }
    public String categoryVersion() { return "1.0.0"; }
    public ArchiveParser.ParsedArchive parseArchive(UUID batch,UUID project) throws IOException { return category.parseArchive(batch,descriptor.taskType()); }
    public JsonNode readInput(UUID project,UUID sample,String path) { return category.readInput(project,sample,path); }
    public void validateResult(UUID spec,UUID sample,Set<String> labels,JsonNode result,boolean done) {
        var row=s.one("SELECT editor_config::text AS config FROM spec_version WHERE id=?",spec);
        validator.validate(s.read((String)row.get("config")),result,done,sample);
    }
    public Set<String> exportFormats() { return Set.of(descriptor.id()+"-jsonl-zip"); }
    public ExportData export(String format,List<Map<String,Object>> rows) {
        if (!exportFormats().contains(format)) throw error(422,"UNSUPPORTED_EXPORT_FORMAT","插件不支持该导出格式");
        var lines=new StringBuilder();for(var row:rows)lines.append(s.write(row)).append('\n');
        return new ExportData("results.jsonl",lines.toString().getBytes(StandardCharsets.UTF_8));
    }
}
