package com.supervision.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.supervision.common.PageResult;
import com.supervision.dto.SpaceRequests;
import com.supervision.entity.*;
import com.supervision.exception.BusinessException;
import jakarta.persistence.EntityManager;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.LocalDate;
import java.util.*;

@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class SpaceDocumentService {
    private static final Set<String> CATEGORIES = Set.of("图纸", "施工资料", "验收资料", "检测报告", "现场照片", "其他");
    private final EntityManager em;
    private final ProjectSpaceService spaces;
    private final ProjectAccessService access;
    private final AttachmentAccessService attachments;
    private final FileStorageService storage;
    private final ObjectMapper mapper;

    public SpaceDocument get(Long id) {
        SpaceDocument d = em.find(SpaceDocument.class, id);
        if (d == null || !"active".equals(d.getStatus())) throw new BusinessException(404, "空间资料不存在或已移除");
        access.requireRead(d.getProjectId()); return d;
    }
    private String hash(Object input) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(mapper.writeValueAsString(input).getBytes(StandardCharsets.UTF_8))); }
        catch (Exception e) { throw new IllegalStateException(e); }
    }
    @Transactional
    public Map<String, Object> create(SpaceRequests.Document input, String requestId) {
        spaces.validate(input); spaces.lockProject(input.projectId());
        if (requestId == null || !requestId.matches("[a-zA-Z0-9_-]{16,100}")) throw new BusinessException(400, "缺少资料创建请求唯一标识");
        String key = access.currentUser().getId() + ":" + requestId, fingerprint = hash(input);
        SpaceDocument old = em.createQuery("select d from SpaceDocument d where d.requestKey=:key", SpaceDocument.class).setParameter("key", key).getResultStream().findFirst().orElse(null);
        if (old != null) {
            if (!old.getRequestHash().equals(fingerprint)) throw new BusinessException(409, "同一请求标识不可提交不同资料");
            return view(get(old.getId()));
        }
        SpaceDocument d = new SpaceDocument(); d.setProjectId(input.projectId()); d.setUploaderId(access.currentUser().getId()); d.setRequestKey(key); d.setRequestHash(fingerprint);
        apply(d, input, true); em.persist(d); em.flush(); sync(d, input.spaceIds());
        spaces.audit(d.getProjectId(), "上传空间资料", "id=" + d.getId() + " " + d.getName()); em.flush(); return view(d);
    }
    private void apply(SpaceDocument d, SpaceRequests.Document input, boolean create) {
        if (!CATEGORIES.contains(input.category())) throw new BusinessException(400, "资料分类无效");
        if (!d.getProjectId().equals(input.projectId())) throw new BusinessException(400, "不可更换资料项目");
        String path = attachments.normalize(input.filePath());
        if (!create && !path.equals(d.getFilePath())) throw new BusinessException(400, "文件不允许覆盖，请重新上传为新资料");
        d.setFilePath(attachments.bindDocument(d.getProjectId(), path)); d.setFileSize(storage.size(path));
        d.setFileName(input.fileName().replace('\\', '/').substring(input.fileName().replace('\\', '/').lastIndexOf('/') + 1));
        d.setName(input.name().trim()); d.setCategory(input.category()); d.setDescription(input.description());
    }
    @Transactional
    public Map<String, Object> update(Long id, SpaceRequests.Document input) {
        spaces.validate(input); SpaceDocument d = get(id); spaces.lockProject(d.getProjectId()); em.refresh(d);
        if (!"active".equals(d.getStatus())) throw new BusinessException(404, "资料已移除");
        access.requireEdit(d.getProjectId(), d.getUploaderId()); ProjectSpaceService.version(input.lockVersion(), d.getLockVersion());
        apply(d, input, false); sync(d, input.spaceIds());
        // 仅修改关系时也推进资料版本，避免两端相互覆盖关联。
        d.setUpdateTime(java.time.LocalDateTime.now());
        spaces.audit(d.getProjectId(), "修改空间资料", "id=" + id); em.flush(); return view(d);
    }
    private void sync(SpaceDocument d, List<Long> ids) {
        Map<Long, SpaceDocumentLocation> old = new HashMap<>();
        em.createQuery("select l from SpaceDocumentLocation l where l.documentId=:id", SpaceDocumentLocation.class).setParameter("id", d.getId()).getResultList().forEach(l -> old.put(l.getSpaceId(), l));
        var paths = spaces.bind(d.getProjectId(), ids, old.keySet());
        paths.forEach((id, path) -> {
            if (old.remove(id) != null) return;
            SpaceDocumentLocation l = new SpaceDocumentLocation(); l.setProjectId(d.getProjectId()); l.setDocumentId(d.getId()); l.setSpaceId(id); l.setPathSnapshot(path); em.persist(l);
        });
        old.values().forEach(em::remove);
    }
    @Transactional
    public void delete(Long id, Long version) {
        SpaceDocument d = get(id); spaces.lockProject(d.getProjectId()); em.refresh(d); access.requireEdit(d.getProjectId(), d.getUploaderId()); ProjectSpaceService.version(version, d.getLockVersion());
        d.setStatus("inactive"); spaces.audit(d.getProjectId(), "移除空间资料", "id=" + id + "，保留物理文件及历史位置");
    }
    public Map<String, Object> view(SpaceDocument d) { return views(List.of(d)).get(0); }
    private List<Map<String, Object>> views(List<SpaceDocument> docs) {
        if (docs.isEmpty()) return List.of();
        Map<Long, List<Map<String, Object>>> locations = new HashMap<>();
        em.createQuery("select l from SpaceDocumentLocation l where l.documentId in :ids order by l.spaceId", SpaceDocumentLocation.class).setParameter("ids", docs.stream().map(SpaceDocument::getId).toList()).getResultList()
                .forEach(l -> locations.computeIfAbsent(l.getDocumentId(), k -> new ArrayList<>()).add(Map.of("spaceId", l.getSpaceId(), "path", l.getPathSnapshot())));
        Map<Long, String> names = new HashMap<>();
        em.createQuery("select u from User u where u.id in :ids", User.class).setParameter("ids", docs.stream().map(SpaceDocument::getUploaderId).toList()).getResultList().forEach(u -> names.put(u.getId(), u.getName()));
        Long uid = access.currentUser().getId(); boolean review = access.canReview(docs.get(0).getProjectId());
        return docs.stream().map(d -> {
            Map<String, Object> v = new LinkedHashMap<>(); v.put("id", d.getId()); v.put("projectId", d.getProjectId()); v.put("name", d.getName()); v.put("category", d.getCategory()); v.put("description", d.getDescription());
            v.put("filePath", d.getFilePath()); v.put("fileName", d.getFileName()); v.put("fileSize", d.getFileSize()); v.put("uploaderId", d.getUploaderId()); v.put("uploaderName", names.getOrDefault(d.getUploaderId(), "已移除人员"));
            v.put("createTime", d.getCreateTime()); v.put("lockVersion", d.getLockVersion()); v.put("spaceSnapshots", locations.getOrDefault(d.getId(), List.of()));
            v.put("spaceIds", locations.getOrDefault(d.getId(), List.of()).stream().map(l -> l.get("spaceId")).toList()); v.put("canEdit", uid.equals(d.getUploaderId()) || review); return v;
        }).toList();
    }
    public PageResult<Map<String, Object>> list(Long projectId, Long spaceId, String scope, String name, String category, LocalDate from, LocalDate to, int page, int size) {
        List<Long> ids = spaces.range(projectId, spaceId, scope); page = Math.max(1, page); size = Math.max(1, Math.min(100, size));
        if (ids.isEmpty()) return new PageResult<>(List.of(), 0, page, size);
        String where = " d.projectId=:pid and d.status='active' and exists (select l.id from SpaceDocumentLocation l where l.documentId=d.id and l.spaceId in :ids)";
        Map<String, Object> p = new HashMap<>(); p.put("pid", projectId); p.put("ids", ids);
        if (name != null && !name.isBlank()) { where += " and lower(d.name) like :name escape '!'"; p.put("name", "%" + ProjectSpaceService.escapeLike(name.toLowerCase(Locale.ROOT)) + "%"); }
        if (category != null && !category.isBlank()) { where += " and d.category=:cat"; p.put("cat", category); }
        if (from != null) { where += " and d.createTime>=:from"; p.put("from", from.atStartOfDay()); }
        if (to != null) { where += " and d.createTime<:to"; p.put("to", to.plusDays(1).atStartOfDay()); }
        var query = em.createQuery("select d from SpaceDocument d where" + where + " order by d.id desc", SpaceDocument.class);
        var count = em.createQuery("select count(d) from SpaceDocument d where" + where, Long.class);
        p.forEach((k, v) -> { query.setParameter(k, v); count.setParameter(k, v); });
        return new PageResult<>(views(query.setFirstResult((page - 1) * size).setMaxResults(size).getResultList()), count.getSingleResult(), page, size);
    }
}
