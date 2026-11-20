package com.supervision.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.supervision.common.*;
import com.supervision.entity.*;
import jakarta.persistence.*;
import jakarta.persistence.criteria.*;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.time.LocalDate;
import java.util.*;

@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class SpaceQueryService {
    private final EntityManager em;
    private final ProjectSpaceService spaces;
    private final ProjectAccessService access;
    private final FieldRecordVisibility visibility;
    private final InspectionChecklist checklists;
    private final SpaceDocumentService documents;

    private Expression<String> problemKey(CriteriaBuilder cb, Root<InspectionProblemLocation> link) {
        return cb.concat(cb.concat(link.get("inspectionId").as(String.class), ":"), link.get("problemId"));
    }
    private Predicate problemFilter(CriteriaBuilder cb, Root<DailyInspection> r, Root<InspectionProblemLocation> l, List<Long> ids, String text, Long foundBy, LocalDate from, LocalDate to) {
        List<Predicate> p = new ArrayList<>(); p.add(cb.equal(r.get("id"), l.get("inspectionId"))); p.add(visibility.predicate(FieldRecordKind.DAILY, r, cb));
        p.add(ids.isEmpty() ? cb.disjunction() : l.get("spaceId").in(ids));
        if (text != null && !text.isBlank()) p.add(cb.like(cb.lower(l.get("problemText")), "%" + ProjectSpaceService.escapeLike(text.toLowerCase(Locale.ROOT)) + "%", '!'));
        if (foundBy != null) p.add(cb.equal(l.get("foundById"), foundBy));
        if (from != null) p.add(cb.greaterThanOrEqualTo(r.get("inspectionDate"), from));
        if (to != null) p.add(cb.lessThanOrEqualTo(r.get("inspectionDate"), to));
        return cb.and(p.toArray(Predicate[]::new));
    }
    public PageResult<Map<String, Object>> problems(Long projectId, Long id, String scope, String text, Long foundBy, LocalDate from, LocalDate to, int page, int size) {
        List<Long> ids = spaces.range(projectId, id, scope); page = Math.max(1, page); size = Math.max(1, Math.min(100, size));
        var cb = em.getCriteriaBuilder();
        CriteriaQuery<Long> count = cb.createQuery(Long.class); var cr = count.from(DailyInspection.class); var cl = count.from(InspectionProblemLocation.class);
        count.select(cb.countDistinct(problemKey(cb, cl))).where(problemFilter(cb, cr, cl, ids, text, foundBy, from, to));
        long total = em.createQuery(count).getSingleResult();
        if (total == 0) return new PageResult<>(List.of(), 0, page, size);
        CriteriaQuery<Tuple> q = cb.createTupleQuery(); var r = q.from(DailyInspection.class); var l = q.from(InspectionProblemLocation.class);
        q.multiselect(l.get("inspectionId"), l.get("problemId")).distinct(true).where(problemFilter(cb, r, l, ids, text, foundBy, from, to)).orderBy(cb.desc(l.get("inspectionId")), cb.asc(l.get("problemId")));
        List<Tuple> keys = em.createQuery(q).setFirstResult((page - 1) * size).setMaxResults(size).getResultList();
        Map<Long, DailyInspection> records = new HashMap<>();
        if (!keys.isEmpty()) em.createQuery("select r from DailyInspection r where r.id in :ids", DailyInspection.class).setParameter("ids", keys.stream().map(t -> t.get(0, Long.class)).toList()).getResultList().forEach(d -> records.put(d.getId(), d));
        Map<Long, Map<String, Map<String, Object>>> parsed = new HashMap<>();
        records.values().forEach(record -> {
            Map<String, Map<String, Object>> ps = new HashMap<>();
            for (JsonNode item : checklists.parse(record.getChecklist()).path("items")) for (JsonNode problem : item.path("problems")) {
                Map<String, Object> v = new LinkedHashMap<>(); v.put("inspectionId", record.getId()); v.put("inspectionCode", record.getCode()); v.put("inspectionDate", record.getInspectionDate()); v.put("status", record.getStatus());
                v.put("checkItemId", item.path("id").asText()); v.put("checkContent", item.path("content").asText()); v.put("problemId", problem.path("id").asText()); v.put("description", problem.path("description").asText());
                // 位置归属检查项：详情取检查项快照，并返回检查项结果与问题数量
                v.put("checkResult", item.path("result").asText()); v.put("problemCount", item.path("problems").size());
                v.put("foundByName", problem.path("foundByName").asText()); v.put("spaceSnapshots", item.path("spaceSnapshots"));
                v.put("sourceUrl", "daily-inspection.html?id=" + record.getId() + "&readonly=true&itemId=" + item.path("id").asText() + "&problemId=" + problem.path("id").asText()); ps.put(problem.path("id").asText(), v);
            }
            parsed.put(record.getId(), ps);
        });
        return new PageResult<>(keys.stream().map(t -> parsed.get(t.get(0, Long.class)).get(t.get(1, String.class))).filter(Objects::nonNull).toList(), total, page, size);
    }
    public Map<String, Object> summary(Long projectId, Long id) {
        List<Long> ids = spaces.range(projectId, id, "subtree");
        Map<String, Object> result = new LinkedHashMap<>(); result.put("canManageStructure", access.canReview(projectId)); result.put("canUpload", true);
        result.put("buildingCount", 0L); result.put("floorCount", 0L); result.put("roomCount", 0L);
        if (!ids.isEmpty()) for (Object[] row : em.createQuery("select s.nodeType,count(s) from ProjectSpace s where s.id in :ids group by s.nodeType", Object[].class).setParameter("ids", ids).getResultList()) result.put(row[0] + "Count", row[1]);
        result.put("documentCount", documents.list(projectId, id, "subtree", null, null, null, null, 1, 1).getTotal());
        result.put("problemCount", problems(projectId, id, "subtree", null, null, null, null, 1, 1).getTotal());
        return result;
    }
    /** 当前分页节点一次分组计数，不逐个节点查巡检正文。 */
    public void fillCounts(List<Map<String, Object>> nodes) {
        if (nodes.isEmpty()) return;
        List<Long> ids = nodes.stream().map(n -> ((Number) n.get("id")).longValue()).toList();
        Map<Long, Map<String, Object>> indexed = new HashMap<>(); nodes.forEach(n -> { n.put("documentCount", 0L); n.put("problemCount", 0L); indexed.put(((Number) n.get("id")).longValue(), n); });
        var cb = em.getCriteriaBuilder();
        var dq = cb.createTupleQuery(); var b = dq.from(ProjectSpace.class); var s = dq.from(ProjectSpace.class); var l = dq.from(SpaceDocumentLocation.class); var d = dq.from(SpaceDocument.class);
        dq.multiselect(b.get("id"), cb.countDistinct(d.get("id"))).where(b.get("id").in(ids), cb.equal(s.get("projectId"), b.get("projectId")), cb.like(s.get("idPath"), cb.concat(b.get("idPath"), "%")),
                cb.equal(l.get("spaceId"), s.get("id")), cb.equal(d.get("id"), l.get("documentId")), cb.equal(d.get("status"), "active"), access.scope(d, cb)).groupBy(b.get("id"));
        em.createQuery(dq).getResultList().forEach(t -> indexed.get(t.get(0, Long.class)).put("documentCount", t.get(1, Long.class)));
        var pq = cb.createTupleQuery(); var pb = pq.from(ProjectSpace.class); var ps = pq.from(ProjectSpace.class); var pl = pq.from(InspectionProblemLocation.class); var pr = pq.from(DailyInspection.class);
        pq.multiselect(pb.get("id"), cb.countDistinct(problemKey(cb, pl))).where(pb.get("id").in(ids), cb.equal(ps.get("projectId"), pb.get("projectId")), cb.like(ps.get("idPath"), cb.concat(pb.get("idPath"), "%")),
                cb.equal(pl.get("spaceId"), ps.get("id")), cb.equal(pr.get("id"), pl.get("inspectionId")), visibility.predicate(FieldRecordKind.DAILY, pr, cb)).groupBy(pb.get("id"));
        em.createQuery(pq).getResultList().forEach(t -> indexed.get(t.get(0, Long.class)).put("problemCount", t.get(1, Long.class)));
    }
}
