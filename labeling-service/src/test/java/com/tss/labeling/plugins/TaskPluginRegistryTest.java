package com.tss.labeling.plugins;

import org.junit.jupiter.api.Test;
import com.tss.labeling.tasks.TaskTemplates;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.tss.labeling.imports.ArchiveParser;

class TaskPluginRegistryTest {
    private TaskCategoryRegistry imageCategories() {
        return new TaskCategoryRegistry(List.of(new ImageCategoryPlugin(null, null)));
    }
    private TaskPlugin plugin(TaskPlugin.Descriptor descriptor) {
        return new TaskPlugin() {
            public Descriptor descriptor() { return descriptor; }
            public Set<String> exportFormats() { return Set.of(descriptor.id()+"-export"); }
            public ArchiveParser.ParsedArchive parseArchive(UUID batch,UUID project) { throw new UnsupportedOperationException(); }
            public JsonNode readInput(UUID project,UUID sample,String path) { throw new UnsupportedOperationException(); }
            public void validateResult(UUID spec,UUID sample,Set<String> labels,JsonNode result,boolean done) { throw new UnsupportedOperationException(); }
            public ExportData export(String format,List<Map<String,Object>> rows) { throw new UnsupportedOperationException(); }
        };
    }
    private TaskPlugin.Descriptor version(String version, boolean active, boolean ready, boolean current) {
        var old=BuiltInPlugins.descriptor("IMAGE_CLASSIFICATION","图片分类");
        return new TaskPlugin.Descriptor(old.id(),version,old.name(),old.taskType(),old.inputFormat(),old.resultFormat(),old.inputSchemaId(),old.resultSchemaId(),old.editorKey(),active,current,new TaskPlugin.Capabilities(true,true,true,true,ready));
    }
    @Test void duplicateIdsVersionsAndDefaultsFailAtStartup() {
        var first=plugin(version("1.0.0",true,true,true));
        assertThrows(IllegalStateException.class,()->new TaskPluginRegistry(List.of(first,first)));
        assertThrows(IllegalStateException.class,()->new TaskPluginRegistry(List.of(first,plugin(version("2.0.0",true,true,true)))));
    }
    @Test void unavailableAndIncompletePluginsCannotCreateProjectsButRemainDiscoverable() {
        var registry=new TaskPluginRegistry(List.of(plugin(version("1.0.0",false,true,true)),plugin(version("2.0.0",true,false,false))));
        assertEquals(2,registry.templates().size());
        assertFalse((Boolean)registry.templates().get(0).get("enabled"));
        assertFalse((Boolean)registry.templates().get(1).get("enabled"));
        assertThrows(RuntimeException.class,()->registry.forCreation("IMAGE_CLASSIFICATION",null,null));
        assertThrows(RuntimeException.class,()->registry.forCreation("IMAGE_CLASSIFICATION","image-classification","2.0.0"));
        assertNotNull(registry.resolve("IMAGE_CLASSIFICATION","image-classification","1.0.0"));
    }
    @Test void frozenVersionNeverFallsBackAndBindingTamperingIsRejected() {
        var first=plugin(version("1.0.0",true,true,true));
        var second=plugin(version("2.0.0",true,true,false));
        var registry=new TaskPluginRegistry(List.of(first,second));
        var frozen=new HashMap<String,Object>();
        frozen.put("task_type","IMAGE_CLASSIFICATION");frozen.put("template_id","image-classification");frozen.put("template_version","1.0.0");
        frozen.put("schema_digest",first.descriptor().digest());
        assertSame(first,registry.frozen(frozen));
        frozen.put("template_version","3.0.0");
        assertThrows(RuntimeException.class,()->registry.frozen(frozen));
        frozen.put("template_version","1.0.0");frozen.put("input_schema_id","wrong-schema");
        assertThrows(RuntimeException.class,()->registry.frozen(frozen));
        assertThrows(RuntimeException.class,()->registry.resolve("TIME_SERIES","image-classification","1.0.0"));
        assertThrows(RuntimeException.class,()->registry.resolve("IMAGE_CLASSIFICATION","image-classification",null));
    }
    @Test void builtInDigestsStayCompatibleWithExistingFrozenSpecifications() {
        for(String type:List.of("IMAGE_CLASSIFICATION","TIME_SERIES"))
            assertEquals(TaskTemplates.digest(type),BuiltInPlugins.descriptor(type,"显示名不改变契约").digest());
    }
    @Test void creationCatalogueIncludesImageClassificationAndRejectsRetiredImageType() {
        var types=List.of("IMAGE_CLASSIFICATION","IMAGE_MULTILABEL","TIME_SERIES");
        var installed = new ArrayList<TaskPlugin>(types.stream().map(type->plugin(BuiltInPlugins.descriptor(type,type))).toList());
        var registry=new TaskPluginRegistry(installed);
        assertEquals(3,registry.templates().size());
        var available=registry.templates().stream().filter(item->Boolean.TRUE.equals(item.get("creationAvailable"))).toList();
        assertEquals(Set.of("IMAGE_CLASSIFICATION","IMAGE_MULTILABEL","TIME_SERIES"),available.stream().map(item->item.get("taskType")).collect(java.util.stream.Collectors.toSet()));
        assertEquals("time-series-window", available.stream().filter(item -> "TIME_SERIES".equals(item.get("taskType")))
                .findFirst().orElseThrow().get("templateId"));
        assertNotNull(registry.forNewProject("TIME_SERIES","time-series-window","1.0.0"));
        assertThrows(RuntimeException.class,()->registry.resolve("TIME_SERIES","time-series","1.0.0"));
        assertThrows(RuntimeException.class,()->registry.forNewProject("COMPUTER_VISION","computer-vision","1.0.0"));
        assertThrows(RuntimeException.class,()->registry.resolve("COMPUTER_VISION","computer-vision","1.0.0"));
        assertNotNull(registry.forNewProject("IMAGE_CLASSIFICATION","image-classification","1.0.0"));
        assertEquals("image-classification-v1",registry.resolve("IMAGE_CLASSIFICATION","image-classification","1.0.0").descriptor().resultFormat());
        assertThrows(RuntimeException.class,()->registry.resolve("TIMESERIES_ANNOTATION","energy-station-day","1.0.0"));
    }
    @Test void imageClassificationValidatesAndExportsWithoutLabelStudioRuntime() {
        var plugin=new ImageClassificationPlugin(imageCategories());
        var json=new ObjectMapper();
        var sample=UUID.randomUUID();
        var spec=UUID.randomUUID();
        var accepted=json.createObjectNode().put("labelId","normal");
        plugin.validateResult(spec,sample,Set.of("normal","defect"),accepted,true);
        plugin.validateResult(spec,sample,Set.of("normal"),json.createObjectNode(),false);
        assertThrows(RuntimeException.class,()->plugin.validateResult(spec,sample,Set.of("normal"),json.createObjectNode(),true));
        assertThrows(RuntimeException.class,()->plugin.validateResult(spec,sample,Set.of("defect"),accepted,true));
        var data=plugin.export("classification-csv-zip",List.of(Map.of("sampleId",sample.toString(),"result",accepted)));
        assertEquals("results.csv",data.filename());
        assertTrue(new String(data.bytes(),java.nio.charset.StandardCharsets.UTF_8).contains("normal"));
    }
    @Test void imageClassificationDeclaresImageCategoryWithoutChangingFrozenDigest() {
        var image = new ImageClassificationPlugin(imageCategories());
        var registry = new TaskPluginRegistry(List.of(image));
        var entry = registry.templates().stream()
                .filter(item -> "image-classification".equals(item.get("templateId"))).findFirst().orElseThrow();
        assertEquals("image", entry.get("categoryId"));
        assertEquals("1.0.0", entry.get("categoryVersion"));
        assertEquals(TaskTemplates.digest("IMAGE_CLASSIFICATION"), entry.get("schemaDigest"));
    }
    @Test void imageCategoryIsRegisteredIndependentlyAndChecksChildInputContracts() {
        var image = new ImageCategoryPlugin(null, null);
        var categories = new TaskCategoryRegistry(List.of(image));
        assertEquals("image", categories.templates().get(0).get("categoryId"));
        assertEquals("1.0.0", categories.templates().get(0).get("categoryVersion"));
        assertThrows(IllegalStateException.class, () -> new TaskCategoryRegistry(List.of(image, image)));
        assertThrows(RuntimeException.class, () -> categories.resolve("image", "2.0.0"));
        assertThrows(RuntimeException.class, () -> new TaskPluginRegistry(
                List.of(new ImageClassificationPlugin(categories)), new TaskCapabilityRegistry(), new TaskCategoryRegistry(List.of())));
        TaskPlugin mismatched = new ImageClassificationPlugin(categories) {
            @Override public Descriptor descriptor() {
                var original = super.descriptor();
                return new Descriptor(original.id(), original.version(), original.name(), original.taskType(), "different-input",
                        original.resultFormat(), original.inputSchemaId(), original.resultSchemaId(), original.editorKey(),
                        original.enabled(), original.defaultVersion(), original.capabilities());
            }
        };
        assertThrows(IllegalStateException.class, () -> new TaskPluginRegistry(
                List.of(mismatched), new TaskCapabilityRegistry(), categories));
    }
    @Test void retiredTimeSeriesPluginsRemainResolvableForReadOnlyHistoryButAreNotSelectable() {
        var categories = new TaskCategoryRegistry(List.of(new TimeSeriesCategoryPlugin(null, null, null)));
        var current = new TimeSeriesWindowPlugin(categories, null, null, null, null);
        var oldGeneric = new HistoricalTimeSeriesPlugin(categories, null, null);
        var oldEnergy = new HistoricalEnergyStationDayPlugin(null);
        var registry = new TaskPluginRegistry(List.of(current, oldGeneric, oldEnergy),
                new TaskCapabilityRegistry(), categories);

        assertEquals(List.of("time-series-window"), registry.templates().stream()
                .map(item -> item.get("templateId")).toList());
        assertSame(oldGeneric, registry.resolve("TIME_SERIES", "time-series", "1.0.0"));
        assertSame(oldEnergy, registry.resolve("TIMESERIES_ANNOTATION", "energy-station-day", "1.0.0"));
        assertThrows(RuntimeException.class, () -> registry.forCreation("TIME_SERIES", "time-series", "1.0.0"));
        assertThrows(RuntimeException.class, () -> registry.writable(oldEnergy));
    }
    @Test void timeSeriesCategoryIsRegisteredIndependentlyAndKeepsFrozenTaskContract() {
        var categories = new TaskCategoryRegistry(List.of(new TimeSeriesCategoryPlugin(null, null, null)));
        var plugin = new NativeTaskPlugin(BuiltInPlugins.descriptor("TIME_SERIES", "时序标注"), categories, null, null);
        var registry = new TaskPluginRegistry(List.of(plugin), new TaskCapabilityRegistry(), categories);
        var entry = registry.templates().get(0);
        assertEquals("time-series", entry.get("categoryId"));
        assertEquals("1.0.0", entry.get("categoryVersion"));
        assertEquals("time-series-input@1.0.0", categories.templates().get(0).get("inputSchemaId"));
        assertEquals(TaskTemplates.digest("TIME_SERIES"), entry.get("schemaDigest"));
        assertThrows(RuntimeException.class, () -> new NativeTaskPlugin(
                BuiltInPlugins.descriptor("TIME_SERIES", "时序标注"), imageCategories(), null, null));
    }
    @Test void imageMultilabelValidatesIndependentResultContractAndExports() {
        var plugin = new ImageMultilabelPlugin(imageCategories());
        var json = new ObjectMapper();
        var result = json.createObjectNode();
        result.putArray("labelIds").add("normal").add("defect");
        plugin.validateResult(UUID.randomUUID(), UUID.randomUUID(), Set.of("normal", "defect"), result, true);
        assertEquals("image", plugin.categoryId());
        assertEquals("image-multilabel-v1", plugin.descriptor().resultFormat());
        var duplicate = result.deepCopy();
        duplicate.putArray("labelIds").add("normal").add("normal");
        assertThrows(RuntimeException.class, () -> plugin.validateResult(UUID.randomUUID(), UUID.randomUUID(), Set.of("normal"), duplicate, true));
        assertThrows(RuntimeException.class, () -> plugin.validateResult(UUID.randomUUID(), UUID.randomUUID(), Set.of("normal"), json.createObjectNode(), true));
        var data = plugin.export("multilabel-csv-zip", List.of(Map.of("sampleId", "sample", "result", result)));
        assertTrue(new String(data.bytes(), java.nio.charset.StandardCharsets.UTF_8).contains("normal"));
    }
}
