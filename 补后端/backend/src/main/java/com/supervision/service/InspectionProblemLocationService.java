package com.supervision.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import com.supervision.entity.*;
import com.supervision.exception.BusinessException;
import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.util.*;

/** 检查项持有位置；问题继承所属检查项的位置并展开为派生检索索引。 */
@Service
@RequiredArgsConstructor
@Transactional
public class InspectionProblemLocationService {
    private final EntityManager em;
    private final ProjectSpaceService spaces;
    private final InspectionChecklist checklists;

    public String normalize(String raw, String previous, Long projectId) {
        if (raw == null || raw.isBlank()) return raw;
        ObjectNode root = checklists.parse(raw);
        ObjectNode rawRoot = checklists.parseRaw(raw);
        ObjectNode previousRaw = checklists.parseRaw(previous);
        Map<String, JsonNode> rawItems = new HashMap<>();
        for (JsonNode item : rawRoot.path("items")) rawItems.put(item.path("id").asText(), item);
        // 数据库旧值：v1 问题级显式位置按问题继承；v2 检查项层独有的位置对旧客户端只保留不清除
        Map<String, Map<String, Set<Long>>> previousProblemIds = new HashMap<>();
        Map<String, Set<Long>> previousItemOnly = new HashMap<>();
        for (JsonNode item : previousRaw.path("items")) {
            String itemId = item.path("id").asText();
            Map<String, Set<Long>> byProblem = new HashMap<>();
            Set<Long> problemUnion = new TreeSet<>();
            for (JsonNode p : item.path("problems")) {
                Set<Long> ids = ids(p); byProblem.put(p.path("id").asText(), ids); problemUnion.addAll(ids);
            }
            previousProblemIds.put(itemId, byProblem);
            Set<Long> itemOnly = new TreeSet<>();
            if (item.has("spaceIds")) { itemOnly.addAll(ids(item)); itemOnly.removeAll(problemUnion); }
            previousItemOnly.put(itemId, itemOnly);
        }
        Map<String, JsonNode> previousItems = new HashMap<>();
        for (JsonNode item : checklists.parse(previous).path("items")) previousItems.put(item.path("id").asText(), item);
        for (JsonNode value : root.path("items")) {
            ObjectNode item = (ObjectNode) value;
            String itemId = item.path("id").asText();
            JsonNode rawItem = rawItems.get(itemId);
            JsonNode savedItem = previousItems.get(itemId);
            Set<Long> previousIds = ids(savedItem);
            Set<Long> requested;
            if (rawItem.has("spaceIds")) requested = ids(rawItem);
            else {
                // v1 请求：显式问题位置生效，缺省问题继承其历史位置；检查项层独有位置原样保留
                requested = new TreeSet<>(previousItemOnly.getOrDefault(itemId, Set.of()));
                Map<String, Set<Long>> byProblem = previousProblemIds.getOrDefault(itemId, Map.of());
                for (JsonNode p : rawItem.path("problems")) {
                    String problemId = p.path("id").asText();
                    requested.addAll(p.has("spaceIds") ? ids(p) : byProblem.getOrDefault(problemId, Set.of()));
                }
            }
            Map<Long, String> savedPaths = new HashMap<>();
            if (savedItem != null) for (JsonNode s : savedItem.path("spaceSnapshots")) savedPaths.put(s.path("spaceId").asLong(), s.path("path").asText());
            // 无问题检查项同样执行项目归属、启用状态与引用保护校验
            Map<Long, String> paths = requested.isEmpty() ? Map.of() : spaces.bind(projectId, requested, previousIds);
            // 先移除再追加，保证 v1/v2 输入输出同一字段顺序，旧客户端仅改正文时清单字节不变
            item.remove(List.of("spaceIds", "spaceSnapshots"));
            ArrayNode targetIds = item.putArray("spaceIds"), snapshots = item.putArray("spaceSnapshots");
            paths.forEach((id, path) -> {
                targetIds.add(id); ObjectNode s = snapshots.addObject(); s.put("spaceId", id);
                s.put("path", previousIds.contains(id) && savedPaths.containsKey(id) ? savedPaths.get(id) : path);
            });
            // 问题不再持有位置，统一继承检查项
            for (JsonNode p : item.path("problems")) ((ObjectNode) p).remove(List.of("spaceIds", "spaceSnapshots"));
        }
        String result = root.toString();
        if (result.length() > 60000) throw new BusinessException(400, "检查明细含位置快照后超过 60000 字符，请减少内容或选择上级范围");
        return result;
    }
    private Set<Long> ids(JsonNode node) {
        Set<Long> result = new TreeSet<>();
        if (node != null) node.path("spaceIds").forEach(n -> result.add(n.asLong()));
        return result;
    }
    /** 与巡检正文同一事务；以差量更新避免删除后重插触发唯一键顺序问题。每个问题对检查项每个位置一条索引。 */
    public void sync(DailyInspection record) {
        Map<String, InspectionProblemLocation> existing = new HashMap<>();
        em.createQuery("select l from InspectionProblemLocation l where l.inspectionId=:id", InspectionProblemLocation.class).setParameter("id", record.getId()).getResultList()
                .forEach(l -> existing.put(l.getProblemId() + ":" + l.getSpaceId(), l));
        if (!"inactive".equals(record.getStatus())) for (JsonNode item : checklists.parse(record.getChecklist()).path("items")) {
            Set<Long> locations = ids(item);
            for (JsonNode p : item.path("problems")) for (Long spaceId : locations) {
                String key = p.path("id").asText() + ":" + spaceId;
                InspectionProblemLocation l = existing.remove(key); boolean fresh = l == null;
                if (fresh) l = new InspectionProblemLocation();
                l.setProjectId(record.getProjectId()); l.setInspectionId(record.getId()); l.setCheckItemId(item.path("id").asText()); l.setProblemId(p.path("id").asText());
                l.setSpaceId(spaceId); l.setProblemText(p.path("description").asText()); l.setFoundById(p.hasNonNull("foundById") ? p.path("foundById").asLong() : null);
                if (fresh) em.persist(l);
            }
        }
        existing.values().forEach(em::remove);
    }
    /** 启动重建：无登录上下文，按规范化副本差量重建索引并标记历史引用；不重写正文与历史事件。 */
    public void rebuild(DailyInspection record) {
        Set<Long> referenced = new TreeSet<>();
        for (JsonNode item : checklists.parse(record.getChecklist()).path("items")) referenced.addAll(ids(item));
        if (!referenced.isEmpty()) em.createQuery("select s from ProjectSpace s where s.id in :ids", ProjectSpace.class)
                .setParameter("ids", referenced).getResultList().forEach(s -> s.setEverReferenced(true));
        sync(record);
    }
    /** 单条记录加锁重建；返回是否执行了迁移（v2 正文由保存链路维护索引，无需重建）。 */
    public boolean rebuildIfLegacy(Long inspectionId) {
        DailyInspection record = em.find(DailyInspection.class, inspectionId, LockModeType.PESSIMISTIC_WRITE);
        if (record == null || record.getChecklist() == null || record.getChecklist().isBlank()) return false;
        if (checklists.parseRaw(record.getChecklist()).path("version").asInt() == 2) return false;
        rebuild(record);
        return true;
    }
}