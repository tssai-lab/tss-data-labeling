package com.tss.labeling.imports;

import com.fasterxml.jackson.databind.*;
import com.tss.labeling.identity.ActorService.ActorContext;
import org.apache.commons.csv.CSVFormat;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.*;
import static com.tss.labeling.tasks.TaskService.error;

/** CSV 字段映射器，将记录转换为平台原生样本输入。 */
@Service
public class CsvTaskMappingService {
    private final NativeTaskService tasks;private final ObjectMapper json;private final org.springframework.jdbc.core.JdbcTemplate db;private final ImportSettings settings;
    public CsvTaskMappingService(NativeTaskService tasks,ObjectMapper json,org.springframework.jdbc.core.JdbcTemplate db,ImportSettings settings){this.tasks=tasks;this.json=json;this.db=db;this.settings=settings;}
    @Transactional
    public JsonNode map(ActorContext actor,UUID project,UUID resource,Mapping input,String key) {
        var file=tasks.ownerInputResource(actor,project,resource);
        if(!"text/csv".equals(file.mediaType()))throw error(422,"INVALID_MAPPING_INPUT","请选择 CSV 资源");
        if("rows".equals(input.mode()))return rows(actor,project,resource,input,key,file);
        throw error(422,"INVALID_MAPPING_INPUT","时序标注请上传能耗数据集ZIP，不支持通用CSV曲线映射");
    }
    /** One CSV record becomes one native task; resources retain their archive-relative identity. */
    private JsonNode rows(ActorContext actor,UUID project,UUID resource,Mapping input,String key,ImportService.SampleFile file) {
        if(input.columnMapping()==null || input.columnMapping().isEmpty())throw error(422,"INVALID_MAPPING","请选择任务字段和来源列");
        var row=db.queryForMap("SELECT batch_id,source_path,content_sha256 FROM input_resource WHERE id=? AND project_id=?",resource,project);
        Set<String> resourceFields=new HashSet<>(input.resourceFields()==null?List.of():input.resourceFields());
        Set<String> jsonFields=new HashSet<>(input.jsonFields()==null?List.of():input.jsonFields());
        if(!input.columnMapping().keySet().containsAll(resourceFields) || !input.columnMapping().keySet().containsAll(jsonFields))throw error(422,"INVALID_MAPPING","字段类型不属于当前映射");
        var output=json.createArrayNode();
        try(var reader=new PushbackReader(new InputStreamReader(file.resource().getInputStream(),StandardCharsets.UTF_8.newDecoder()),1)) {
            int first=reader.read();if(first!=-1 && first!=0xFEFF)reader.unread(first);
            try(var csv=CSVFormat.DEFAULT.builder().setDelimiter(delimiter(input)).setHeader().setSkipHeaderRecord(true).build().parse(reader)) {
                if(!csv.getHeaderNames().containsAll(input.columnMapping().values()))throw error(422,"INVALID_MAPPING","字段不属于当前 CSV");
                for(var record:csv) {
                    if(output.size()>=settings.maxEntries())throw error(422,"MAPPING_SAMPLE_LIMIT","本次映射的样本数超过当前导入配置上限");
                    var task=output.addObject();var data=task.putObject("data");
                    for(var entry:input.columnMapping().entrySet()) {
                        if(entry.getKey().isBlank() || entry.getKey().startsWith("$"))throw error(422,"INVALID_MAPPING","输入字段名无效");
                        String value=record.get(entry.getValue());
                        JsonNode mapped=jsonFields.contains(entry.getKey())?json.readTree(value):json.getNodeFactory().textNode(value);
                        if(mapped==null)throw error(422,"INVALID_MAPPING","JSON 字段不能为空");
                        if(resourceFields.contains(entry.getKey()))mapped=resourcePath(mapped,(UUID)row.get("batch_id"),(String)row.get("source_path"));
                        data.set(entry.getKey(),mapped);
                    }
                    task.putObject("meta").put("inputResourceId",resource.toString()).put("inputHash",(String)row.get("content_sha256")).put("sourceRow",record.getRecordNumber())
                        .set("mapping",json.valueToTree(input));
                }
            }
        }catch(IOException|UncheckedIOException exc){throw error(422,"INVALID_CSV","CSV 或 JSON 字段不可读取");}
        if(output.isEmpty())throw error(422,"INVALID_CSV","CSV 没有数据行");
        if(key==null || key.isBlank() || key.length()>200)throw error(400,"INVALID_REQUEST","需要有效的幂等键");
        int created=0;
        for(int start=0;start<output.size();start+=1000) {
            var part=json.createArrayNode();for(int i=start;i<Math.min(start+1000,output.size());i++)part.add(output.get(i));
            created+=tasks.prepare(actor,project,(UUID)row.get("batch_id"),part,ImportService.digest(("csv:"+key+":"+start).getBytes(StandardCharsets.UTF_8))).path("createdTaskCount").asInt();
        }
        return json.createObjectNode().put("batchId",row.get("batch_id").toString()).put("createdTaskCount",created).put("mappedTaskCount",output.size());
    }
    private JsonNode resourcePath(JsonNode value,UUID batch,String source) {
        if(value.isArray()){var out=json.createArrayNode();for(var item:value)out.add(resourcePath(item,batch,source));return out;}
        if(!value.isTextual() || value.asText().isBlank())throw error(422,"INVALID_RESOURCE_PATH","引用资源必须是路径或路径数组");
        try {
            String name=value.asText().replace('\\','/');
            if(name.contains(":") || name.startsWith("/"))throw error(422,"INVALID_RESOURCE_PATH","请引用同包内资源");
            java.nio.file.Path parent=java.nio.file.Path.of(source).getParent();
            var path=(parent==null?java.nio.file.Path.of(name):parent.resolve(name)).normalize();
            if(path.isAbsolute() || path.startsWith(".."))throw error(422,"INVALID_RESOURCE_PATH","资源路径越界");
            String normalized=path.toString().replace('\\','/');
            if(db.queryForList("SELECT id FROM input_resource WHERE batch_id=? AND source_path=?",batch,normalized).isEmpty())throw error(422,"RESOURCE_NOT_FOUND","CSV 引用的资源不存在："+name);
            return json.getNodeFactory().textNode(normalized);
        }catch(java.nio.file.InvalidPathException exc){throw error(422,"INVALID_RESOURCE_PATH","资源路径无效");}
    }
    private char delimiter(Mapping input){String delimiter=input.delimiter();if(delimiter==null || delimiter.isEmpty())return ',';if(delimiter.length()!=1 || "\r\n\"".contains(delimiter))throw error(422,"INVALID_MAPPING","分隔符无效");return delimiter.charAt(0);}
    private double number(String value){try{double number=Double.parseDouble(value);if(Double.isFinite(number))return number;}catch(NumberFormatException ignored){}throw error(422,"INVALID_CSV_VALUE","时间或通道包含非数值内容");}
    private long timestamp(String value,ZoneId zone) {
        try{return OffsetDateTime.parse(value).toInstant().toEpochMilli();}catch(java.time.format.DateTimeParseException ignored){}
        try{return LocalDateTime.parse(value.replace(' ','T')).atZone(zone).toInstant().toEpochMilli();}catch(java.time.format.DateTimeParseException ignored){}
        try{return LocalDate.parse(value).atStartOfDay(zone).toInstant().toEpochMilli();}catch(java.time.format.DateTimeParseException ignored){}
        throw error(422,"INVALID_CSV_TIME","时间不是有效的 ISO 日期或时间，请使用数值时间或先规范化");
    }
    private long integralTime(String value) {
        try { return Long.parseLong(value); }
        catch(NumberFormatException ignored) { throw error(422,"INVALID_CSV_TIME","数值时间必须是整数毫秒时间戳"); }
    }
    public record Mapping(String timeColumn,List<String> channelColumns,List<String> groupColumns,String timeType,String timezone,String timeUnit,Map<String,String> units,String fieldName,String mode,Map<String,String> columnMapping,List<String> resourceFields,List<String> jsonFields,String delimiter){}
}
