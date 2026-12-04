package com.supervision.service;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import com.supervision.exception.BusinessException;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import java.util.*;

/** 巡视检查明细是记录快照，不依赖模板，也不代表整改闭环；v2 将关联位置归属检查项。 */
@Component
@RequiredArgsConstructor
public class InspectionChecklist {
    private final ObjectMapper mapper;
    private static final Set<String> RESULTS = Set.of("unchecked", "compliant", "noncompliant");
    // 与 PC / 小程序问题类型目录保持一致；检查项 problemType 必选，历史 problems[].type 仅兼容读取。
    private static final Set<String> TYPES = Set.of(
            "质量问题", "材料与构配件", "地基与基础", "主体结构", "防水与屋面", "装饰装修", "给排水与供暖", "通风与空调", "建筑电气与智能建筑", "节能工程", "消防工程", "工序交接与验收", "成品保护与观感质量", "其他质量问题",
            "安全问题", "安全管理与人员持证", "危险性较大的分部分项工程", "基坑与边坡", "模板工程及支撑体系", "脚手架工程", "起重机械与吊装", "高处作业", "施工临时用电", "有限空间作业", "拆除工程", "隧道与地下工程", "施工临时堆载", "施工消防", "临边洞口防护", "施工机具与特种设备", "恶劣天气与冒险作业", "职业健康与应急管理", "其他安全问题",
            "人员问题", "工艺问题", "环保问题", "程序问题", "其他问题");

    private BusinessException invalid(String message) { return new BusinessException(400, message); }

    /** 读取入口：兼容 v1 并输出规范化 v2 副本（问题位置合并到检查项），不修改调用方持有的正文。 */
    public ObjectNode parse(String raw) { return upgrade(parseRaw(raw)); }

    /** 只校验不迁移，保留请求/数据库原始结构，供保存链路区分检查项显式位置与旧问题级位置。 */
    public ObjectNode parseRaw(String raw) {
        if (raw == null || raw.isBlank()) {
            ObjectNode empty = mapper.createObjectNode(); empty.put("version", 2); empty.putArray("items"); return empty;
        }
        if (raw.length() > 60000) throw invalid("检查明细不能超过 60000 字符");
        try {
            JsonNode root = mapper.reader().with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).readTree(raw);
            int version = root.path("version").isIntegralNumber() && root.path("version").canConvertToInt() ? root.path("version").asInt() : 0;
            if (!root.isObject() || (version != 1 && version != 2)
                    || !root.path("items").isArray() || root.path("items").size() > 100)
                throw invalid("检查明细格式或版本不正确，最多 100 项；请保留原始草稿");
            Set<String> ids = new HashSet<>(), problemIds = new HashSet<>();
            int problems = 0, files = 0;
            for (JsonNode item : root.path("items")) {
                checkId(item, ids);
                for (String key : List.of("problemType", "category", "content", "method", "standard")) checkText(item, key);
                // 草稿允许暂未选择，正式提交必须选择；历史问题级 type 继续兼容。
                if (item.has("problemType") && !item.path("problemType").asText().isBlank()
                        && !TYPES.contains(item.path("problemType").asText())) throw invalid("问题类型无效");
                if (!RESULTS.contains(item.path("result").asText())
                        || !item.path("problems").isArray() || item.path("problems").size() > 20)
                    throw invalid("检查项的结果或问题列表无效（每项最多 20 个问题）");
                // 检查项位置选填；历史问题合并后可能超过 50，读取上限放宽，新增绑定仍限 50
                checkLocations(item, 1000, "检查项");
                // 检查项现场照片：可选，旧记录无此字段；与问题附件共用每份 50 个附件的上限
                JsonNode itemPhotos = item.path("photos");
                if (!itemPhotos.isMissingNode()) {
                    if (!itemPhotos.isArray() || itemPhotos.size() > 10) throw invalid("检查项照片必须为列表且最多 10 张");
                    for (JsonNode file : itemPhotos) {
                        checkFile(file, "检查项照片尚未上传或格式无效");
                        files++;
                    }
                }
                for (JsonNode problem : item.path("problems")) {
                    checkId(problem, problemIds);
                    // v1 历史问题级位置仍兼容校验，读取后合并到检查项
                    checkLocations(problem, 50, "问题");
                    for (String key : List.of("name", "type", "description")) checkText(problem, key);
                    // 问题类型选填；历史名称与旧类型继续兼容
                    if (problem.has("type") && !TYPES.contains(problem.path("type").asText())) throw invalid("问题类型无效");
                    if (!problem.path("attachments").isArray()) throw invalid("问题附件必须为列表");
                    for (JsonNode file : problem.path("attachments")) {
                        if (!file.isObject() || !file.path("url").isTextual() || file.path("url").asText().isBlank())
                            throw invalid("问题附件尚未上传或格式无效");
                        checkText(file, "name");
                        if (file.has("size") && (!file.path("size").isIntegralNumber() || !file.path("size").canConvertToLong() || file.path("size").asLong() < 0 || file.path("size").asLong() > 9007199254740991L))
                            throw invalid("附件大小无效");
                        files++;
                    }
                    problems++;
                }
            }
            if (problems > 200 || files > 50) throw invalid("每份巡视最多 200 个问题、50 个附件（含检查项照片与问题附件）");
            return (ObjectNode) root;
        } catch (BusinessException e) { throw e; }
        catch (Exception e) { throw invalid("检查明细无法解析，请保留原始草稿"); }
    }

    /** v1 兼容迁移：问题位置去重合并到检查项，同位置按原问题顺序保留首个有效路径；检查项显式值优先。 */
    private ObjectNode upgrade(ObjectNode root) {
        ObjectNode result = mapper.createObjectNode(); result.put("version", 2);
        ArrayNode items = result.putArray("items");
        for (JsonNode item : root.path("items")) {
            ObjectNode target = ((ObjectNode) item).deepCopy();
            boolean explicit = item.has("spaceIds");
            Map<Long, JsonNode> merged = new LinkedHashMap<>();
            ArrayNode problems = target.putArray("problems");
            for (JsonNode problem : item.path("problems")) {
                if (!explicit) for (JsonNode n : problem.path("spaceIds")) {
                    long spaceId = n.asLong();
                    if (!merged.containsKey(spaceId)) {
                        JsonNode snapshot = null;
                        for (JsonNode s : problem.path("spaceSnapshots")) if (s.path("spaceId").asLong() == spaceId) { snapshot = s; break; }
                        merged.put(spaceId, snapshot);
                    }
                }
                ObjectNode p = ((ObjectNode) problem).deepCopy();
                p.remove(List.of("spaceIds", "spaceSnapshots"));
                problems.add(p);
            }
            ArrayNode ids = target.putArray("spaceIds"), snapshots = target.putArray("spaceSnapshots");
            if (explicit) {
                TreeSet<Long> requested = new TreeSet<>();
                item.path("spaceIds").forEach(n -> requested.add(n.asLong()));
                requested.forEach(ids::add);
                Set<Long> seen = new HashSet<>();
                for (JsonNode s : item.path("spaceSnapshots"))
                    if (requested.contains(s.path("spaceId").asLong()) && seen.add(s.path("spaceId").asLong())) snapshots.add(s);
            } else {
                merged.keySet().stream().sorted().forEach(ids::add);
                for (Long spaceId : merged.keySet().stream().sorted().toList()) {
                    JsonNode s = merged.get(spaceId);
                    if (s != null) snapshots.add(s);
                }
            }
            // 有问题即不符合；删除最后一个问题不自动改判，保留原结果由用户重选
            if (problems.size() > 0) target.put("result", "noncompliant");
            items.add(target);
        }
        return result;
    }

    /** 只读视图：v1 正文输出规范化副本，v2 原样返回；调用方须先脱离 JPA 管理再替换正文。 */
    public String view(String raw) {
        if (raw == null || raw.isBlank()) return raw;
        ObjectNode root = parseRaw(raw);
        return root.path("version").asInt() == 2 ? raw : upgrade(root).toString();
    }

    private void checkId(JsonNode node, Set<String> seen) {
        if (!node.isObject() || !node.path("id").isTextual()
                || !node.path("id").asText().matches("[a-zA-Z0-9_-]{1,100}") || !seen.add(node.path("id").asText()))
            throw invalid("检查项或问题 ID 无效或重复");
    }

    private void checkText(JsonNode node, String key) {
        if (node.has(key) && (!node.path(key).isTextual() || node.path(key).asText().length() > 10000))
            throw invalid("检查明细字段 " + key + " 必须为文本且不超过 10000 字符");
    }

    /** 检查项照片与问题附件共用的文件基本校验：必须有 url，name 为文本，size 为非负整数。 */
    private void checkFile(JsonNode file, String message) {
        if (!file.isObject() || !file.path("url").isTextual() || file.path("url").asText().isBlank()) throw invalid(message);
        checkText(file, "name");
        if (file.has("size") && (!file.path("size").isIntegralNumber() || !file.path("size").canConvertToLong()
                || file.path("size").asLong() < 0 || file.path("size").asLong() > 9007199254740991L))
            throw invalid("附件大小无效");
    }

    private void checkLocations(JsonNode node, int max, String label) {
        if (node.has("spaceIds")) {
            JsonNode locations = node.get("spaceIds");
            if (!locations.isArray() || locations.size() > max) throw invalid(label + "位置必须为列表且最多 " + max + " 项");
            for (JsonNode location : locations) if (!location.isIntegralNumber() || !location.canConvertToLong() || location.asLong() <= 0 || location.asLong() > 9007199254740991L)
                throw invalid(label + "位置 ID 无效");
        }
        if (node.has("spaceSnapshots")) {
            JsonNode snapshots = node.get("spaceSnapshots");
            if (!snapshots.isArray() || snapshots.size() > max) throw invalid(label + "位置快照必须为列表且最多 " + max + " 项");
            for (JsonNode s : snapshots) if (!s.isObject() || !s.path("spaceId").isIntegralNumber() || !s.path("spaceId").canConvertToLong()
                    || s.path("spaceId").asLong() <= 0 || s.path("spaceId").asLong() > 9007199254740991L
                    || !s.path("path").isTextual() || s.path("path").asText().length() > 1000)
                throw invalid(label + "位置快照无效");
        }
    }

    public String normalize(String raw, String previous, Long uid, String userName) {
        if (raw == null || raw.isBlank()) return previous;
        ObjectNode root = parseRaw(raw);
        Map<String, JsonNode> old = new HashMap<>();
        for (JsonNode item : parseRaw(previous).path("items")) for (JsonNode problem : item.path("problems"))
            old.put(problem.path("id").asText(), problem);
        ObjectNode result = mapper.createObjectNode(); result.put("version", 2);
        ArrayNode items = result.putArray("items");
        for (JsonNode item : root.path("items")) {
            ObjectNode target = items.addObject();
            for (String key : List.of("id", "problemType", "content")) target.put(key, item.path(key).asText());
            // 合法但矛盾的结果归一为不符合；非法状态在 parseRaw 已拒绝
            target.put("result", item.path("problems").size() > 0 ? "noncompliant" : item.path("result").asText());
            ArrayNode photos = target.putArray("photos");
            for (JsonNode file : item.path("photos")) {
                ObjectNode f = photos.addObject(); f.put("url", file.path("url").asText()); f.put("name", file.path("name").asText());
                if (file.has("size")) f.set("size", file.get("size"));
            }
            // 位置原样透传（检查项显式或旧问题级），由 InspectionProblemLocationService 统一继承、绑定与重建快照
            if (item.has("spaceIds")) target.set("spaceIds", item.get("spaceIds"));
            ArrayNode problemList = target.putArray("problems");
            for (JsonNode problem : item.path("problems")) {
                ObjectNode p = problemList.addObject();
                p.put("id", problem.path("id").asText());
                // 类型复用历史字段并随新问题保存；名称仅兼容旧记录
                if (problem.hasNonNull("name")) p.put("name", problem.path("name").asText());
                if (problem.hasNonNull("type")) p.put("type", problem.path("type").asText());
                p.put("description", problem.path("description").asText());
                JsonNode saved = old.get(problem.path("id").asText());
                p.put("foundById", saved != null && saved.hasNonNull("foundById") ? saved.path("foundById").asLong() : uid);
                p.put("foundByName", saved != null && saved.hasNonNull("foundByName") ? saved.path("foundByName").asText() : userName);
                ArrayNode fs = p.putArray("attachments");
                for (JsonNode file : problem.path("attachments")) {
                    ObjectNode f = fs.addObject(); f.put("url", file.path("url").asText()); f.put("name", file.path("name").asText());
                    if (file.has("size")) f.set("size", file.get("size"));
                }
                if (problem.has("spaceIds")) p.set("spaceIds", problem.get("spaceIds"));
            }
        }
        String normalized = result.toString();
        if (normalized.length() > 60000) throw invalid("检查明细含人员信息后超过 60000 字符，请减少内容");
        return normalized;
    }

    public void validateForSubmit(String raw) {
        int n = 0;
        for (JsonNode item : parse(raw).path("items")) {
            n++;
            if (item.path("problemType").asText().isBlank()) throw invalid("请选择第 " + n + " 项问题类型");
            // 问题类型必选、检查内容选填；未检查允许提交，有问题时 parse 已归一为不符合
        }
    }

    public String fileJson(String raw) {
        ArrayNode files = mapper.createArrayNode();
        for (JsonNode item : parse(raw).path("items")) {
            item.path("photos").forEach(files::add);
            for (JsonNode problem : item.path("problems")) problem.path("attachments").forEach(files::add);
        }
        return files.toString();
    }
}