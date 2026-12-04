package com.supervision.repository;

import com.supervision.common.FieldRecordKind;
import com.supervision.dto.InspectionProblemStatisticsDtos.*;
import com.supervision.entity.*;
import com.supervision.service.FieldRecordVisibility;
import jakarta.persistence.*;
import jakarta.persistence.criteria.*;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Repository;
import java.time.LocalDate;
import java.util.*;

/** 只读投影与稳定游标；不把无位置问题排除在统计全集之外。 */
@Repository
@RequiredArgsConstructor
public class InspectionProblemStatisticsRepository {
    private final EntityManager em;
    private final FieldRecordVisibility visibility;
    private Predicate filter(Filter f, Long uid, Root<DailyInspection> r, CriteriaBuilder cb) {
        List<Predicate> p = new ArrayList<>();
        p.add(visibility.predicate(FieldRecordKind.DAILY, r, cb));
        p.add(cb.between(r.get("inspectionDate"), f.getFrom(), f.getTo()));
        Predicate saved = r.get("status").in(FieldRecordKind.DAILY_SAVED_STATUSES);
        p.add(f.isIncludeOwnDrafts() ? cb.or(saved, cb.and(cb.equal(r.get("status"), "draft"), cb.equal(r.get("inspectorId"), uid))) : saved);
        if (f.getProjectId() != null) p.add(cb.equal(r.get("projectId"), f.getProjectId()));
        return cb.and(p.toArray(Predicate[]::new));
    }
    public long count(Filter f, Long uid) {
        var cb = em.getCriteriaBuilder(); var q = cb.createQuery(Long.class); var r = q.from(DailyInspection.class);
        q.select(cb.count(r)).where(filter(f, uid, r, cb)); return em.createQuery(q).getSingleResult();
    }
    public List<RecordRow> batch(Filter f, Long uid, LocalDate lastDate, Long lastId) {
        var cb = em.getCriteriaBuilder(); var q = cb.createTupleQuery(); var r = q.from(DailyInspection.class);
        Predicate where = filter(f, uid, r, cb);
        if (lastId != null) where = cb.and(where, cb.or(cb.lessThan(r.get("inspectionDate"), lastDate),
                cb.and(cb.equal(r.get("inspectionDate"), lastDate), cb.lessThan(r.get("id"), lastId))));
        q.multiselect(r.get("id"), r.get("code"), r.get("projectId"), r.get("inspectionDate"), r.get("inspectorId"), r.get("status"), r.get("checklist"))
                .where(where).orderBy(cb.desc(r.get("inspectionDate")), cb.desc(r.get("id")));
        return em.createQuery(q).setMaxResults(100).getResultList().stream().map(t -> new RecordRow(t.get(0, Long.class),
                t.get(1, String.class), t.get(2, Long.class), t.get(3, LocalDate.class), t.get(4, Long.class), t.get(5, String.class), t.get(6, String.class))).toList();
    }
    public List<LinkRow> links(List<Long> records, Collection<Long> projects) {
        if (records.isEmpty() || projects.isEmpty()) return List.of();
        return em.createQuery("select l.inspectionId,l.checkItemId,l.problemId,l.spaceId from InspectionProblemLocation l "
                + "where l.inspectionId in :ids and l.projectId in :projects", Object[].class)
                .setParameter("ids", records).setParameter("projects", projects).getResultList().stream()
                .map(t -> new LinkRow((Long)t[0], (String)t[1], (String)t[2], (Long)t[3])).toList();
    }
    public Map<Long, SpaceRow> spaces(Collection<Long> ids, Collection<Long> projects) {
        Map<Long, SpaceRow> result = new HashMap<>();
        if (ids.isEmpty() || projects.isEmpty()) return result;
        // 控制 IN 参数数量，批量补祖先而不逐问题查询。
        List<Long> all = new ArrayList<>(ids);
        for (int start = 0; start < all.size(); start += 500) {
            em.createQuery("select s.id,s.projectId,s.parentId,s.nodeType,s.idPath,s.name,s.code,s.status from ProjectSpace s "
                    + "where s.id in :ids and s.projectId in :projects", Object[].class)
                    .setParameter("ids", all.subList(start, Math.min(start + 500, all.size()))).setParameter("projects", projects)
                    .getResultList().forEach(t -> result.put((Long)t[0], new SpaceRow((Long)t[0], (Long)t[1], (Long)t[2],
                            (String)t[3], (String)t[4], (String)t[5], (String)t[6], (String)t[7])));
        }
        return result;
    }
    public Map<Long, String> users(Collection<Long> ids) {
        Map<Long, String> result = new HashMap<>(); List<Long> all = new ArrayList<>(ids);
        for (int start = 0; start < all.size(); start += 500) em.createQuery("select u.id,u.name from User u where u.id in :ids", Object[].class)
                .setParameter("ids", all.subList(start, Math.min(start + 500, all.size()))).getResultList()
                .forEach(t -> result.put((Long)t[0], (String)t[1]));
        return result;
    }
    public List<Option> projects(Collection<Long> ids) {
        if (ids.isEmpty()) return List.of();
        return em.createQuery("select p.id,p.name from Project p where p.id in :ids order by p.name,p.id", Object[].class)
                .setParameter("ids", ids).getResultList().stream().map(t -> new Option((Long)t[0], (String)t[1])).toList();
    }
}
