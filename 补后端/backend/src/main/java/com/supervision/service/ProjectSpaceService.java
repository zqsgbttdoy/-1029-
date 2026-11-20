package com.supervision.service;

import com.supervision.common.PageResult;
import com.supervision.dto.SpaceRequests;
import com.supervision.entity.*;
import com.supervision.exception.BusinessException;
import jakarta.persistence.*;
import jakarta.validation.Validator;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.util.*;

@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class ProjectSpaceService {
    private final EntityManager em;
    private final ProjectAccessService access;
    private final Validator validator;

    public static void version(Long expected, Long actual) {
        if (expected == null) throw new BusinessException(428, "缺少版本，请重新打开后操作");
        if (!expected.equals(actual)) throw new BusinessException(409, "数据已被其他人修改，请刷新后重试");
    }
    public void validate(Object input) {
        var errors = validator.validate(input);
        if (!errors.isEmpty()) throw new BusinessException(400, errors.iterator().next().getPropertyPath() + "：" + errors.iterator().next().getMessage());
    }
    /** 所有空间变更及引用新增均先锁项目，避免停用与绑定并发穿透。 */
    @Transactional
    public void lockProject(Long projectId) {
        access.requireRead(projectId);
        Project project = em.find(Project.class, projectId, LockModeType.PESSIMISTIC_WRITE);
        if (project == null || "inactive".equals(project.getStatus())) throw new BusinessException(403, "项目不可用");
    }
    public ProjectSpace get(Long id) {
        ProjectSpace node = id == null ? null : em.find(ProjectSpace.class, id);
        if (node == null || "inactive".equals(node.getStatus())) throw new BusinessException(404, "空间不存在或已删除");
        access.requireRead(node.getProjectId());
        return node;
    }
    private List<Long> pathIds(ProjectSpace node) {
        return Arrays.stream(node.getIdPath().split("/")).filter(s -> !s.isBlank()).map(Long::valueOf).toList();
    }
    public List<Map<String, Object>> path(Long id) {
        ProjectSpace node = get(id);
        Map<Long, ProjectSpace> nodes = loadAncestors(List.of(node));
        return pathIds(node).stream().map(nodes::get).filter(Objects::nonNull).map(n -> view(n, nodes)).toList();
    }
    private Map<Long, ProjectSpace> loadAncestors(List<ProjectSpace> nodes) {
        Set<Long> ids = new HashSet<>(); nodes.forEach(n -> ids.addAll(pathIds(n)));
        Map<Long, ProjectSpace> all = new HashMap<>();
        if (!ids.isEmpty()) em.createQuery("select s from ProjectSpace s where s.id in :ids", ProjectSpace.class).setParameter("ids", ids).getResultList().forEach(n -> all.put(n.getId(), n));
        return all;
    }
    private boolean effectiveActive(ProjectSpace node, Map<Long, ProjectSpace> all) {
        return pathIds(node).stream().allMatch(id -> all.containsKey(id) && "active".equals(all.get(id).getStatus()));
    }
    public boolean effectiveActive(ProjectSpace node) { return effectiveActive(node, loadAncestors(List.of(node))); }
    private String fullPath(ProjectSpace node, Map<Long, ProjectSpace> all) {
        Project project = em.find(Project.class, node.getProjectId());
        List<String> labels = new ArrayList<>(); labels.add(project.getName());
        for (Long id : pathIds(node)) {
            ProjectSpace n = all.get(id);
            if (n != null) labels.add("room".equals(n.getNodeType()) ? n.getCode() + (n.getName().equals(n.getCode()) ? "" : "（" + n.getName() + "）") : n.getName());
        }
        return String.join(" / ", labels);
    }
    public Map<String, Object> view(ProjectSpace n) { return view(n, loadAncestors(List.of(n))); }
    private Map<String, Object> view(ProjectSpace n, Map<Long, ProjectSpace> all) {
        Map<String, Object> v = new LinkedHashMap<>();
        v.put("id", n.getId()); v.put("projectId", n.getProjectId()); v.put("parentId", n.getParentId());
        v.put("nodeType", n.getNodeType()); v.put("code", n.getCode()); v.put("name", n.getName());
        v.put("spaceUse", n.getSpaceUse()); v.put("area", n.getArea()); v.put("description", n.getDescription());
        v.put("sortOrder", n.getSortOrder()); v.put("status", n.getStatus()); v.put("lockVersion", n.getLockVersion());
        v.put("path", fullPath(n, all)); v.put("effectiveActive", effectiveActive(n, all));
        return v;
    }
    public PageResult<Map<String, Object>> list(Long projectId, Long parentId, String keyword, boolean search, boolean selectable, int page, int size) {
        access.requireRead(projectId); page = Math.max(1, page); size = Math.max(1, Math.min(100, size));
        String where = " s.projectId=:pid and s.status<>'inactive'";
        Map<String, Object> params = new HashMap<>(); params.put("pid", projectId);
        if (!search) {
            if (parentId == null) where += " and s.parentId is null";
            else { if (!get(parentId).getProjectId().equals(projectId)) throw new BusinessException(400, "父节点不属于当前项目"); where += " and s.parentId=:parent"; params.put("parent", parentId); }
        }
        if (keyword != null && !keyword.isBlank()) {
            where += " and (lower(s.name) like :q escape '!' or lower(s.code) like :q escape '!')";
            params.put("q", "%" + escapeLike(keyword.trim().toLowerCase(Locale.ROOT)) + "%");
        }
        if (selectable) where += " and not exists (select a.id from ProjectSpace a where a.projectId=s.projectId and s.idPath like concat(a.idPath,'%') and a.status<>'active')";
        var query = em.createQuery("select s from ProjectSpace s where" + where + " order by s.sortOrder,s.code,s.id", ProjectSpace.class);
        var count = em.createQuery("select count(s) from ProjectSpace s where" + where, Long.class);
        params.forEach((k, v) -> { query.setParameter(k, v); count.setParameter(k, v); });
        List<ProjectSpace> nodes = query.setFirstResult((page - 1) * size).setMaxResults(size).getResultList();
        var all = loadAncestors(nodes);
        return new PageResult<>(nodes.stream().map(n -> view(n, all)).toList(), count.getSingleResult(), page, size);
    }
    public static String escapeLike(String value) { return value.replace("!", "!!").replace("%", "!%").replace("_", "!_"); }
    @Transactional
    public Map<String, Object> create(SpaceRequests.Node input) {
        validate(input); lockProject(input.projectId()); access.requireReview(input.projectId());
        ProjectSpace node = createNode(input); em.flush(); return view(node);
    }
    private ProjectSpace createNode(SpaceRequests.Node input) {
        ProjectSpace parent = input.parentId() == null ? null : get(input.parentId());
        String expected = parent == null ? "building" : "building".equals(parent.getNodeType()) ? "floor" : "floor".equals(parent.getNodeType()) ? "room" : "none";
        if (!expected.equals(input.nodeType()) || parent != null && !parent.getProjectId().equals(input.projectId())) throw new BusinessException(400, "空间必须按项目→建筑→楼层→房间逐级创建");
        if (parent != null && !effectiveActive(parent)) throw new BusinessException(409, "父节点或其上级已停用");
        ProjectSpace n = new ProjectSpace(); n.setProjectId(input.projectId()); n.setParentId(input.parentId()); n.setNodeType(input.nodeType());
        n.setScopeKey(parent == null ? "project:" + input.projectId() : "space:" + parent.getId());
        apply(n, input); em.persist(n); em.flush();
        n.setIdPath((parent == null ? "/" : parent.getIdPath()) + n.getId() + "/");
        audit(n.getProjectId(), "新增空间", n.getNodeType() + " " + n.getCode() + " id=" + n.getId()); return n;
    }
    private void apply(ProjectSpace n, SpaceRequests.Node input) {
        String code = input.code().trim(), normalized = code.toUpperCase(Locale.ROOT);
        if (code.isEmpty()) throw new BusinessException(400, "编码或房间号不能为空");
        Long duplicate = em.createQuery("select count(s) from ProjectSpace s where s.projectId=:pid and s.scopeKey=:scope and s.normalizedCode=:code and (:id is null or s.id<>:id)", Long.class)
                .setParameter("pid", n.getProjectId()).setParameter("scope", n.getScopeKey()).setParameter("code", normalized).setParameter("id", n.getId()).getSingleResult();
        if (duplicate > 0) throw new BusinessException(409, "编码/房号已存在（含停用及删除记录）：" + code);
        String name = input.name() == null ? "" : input.name().trim();
        if (name.isEmpty() && !"room".equals(n.getNodeType())) throw new BusinessException(400, "请填写建筑或楼层名称");
        n.setCode(code); n.setNormalizedCode(normalized); n.setName(name.isEmpty() ? code : name);
        n.setSpaceUse(input.spaceUse()); n.setArea(input.area()); n.setDescription(input.description()); n.setSortOrder(input.sortOrder() == null ? 0 : input.sortOrder());
    }
    @Transactional
    public List<Map<String, Object>> batch(SpaceRequests.Batch input) {
        validate(input); lockProject(input.projectId()); access.requireReview(input.projectId());
        List<ProjectSpace> nodes = new ArrayList<>();
        for (SpaceRequests.Node item : input.nodes()) {
            validate(item); if (!input.projectId().equals(item.projectId())) throw new BusinessException(400, "批次不得跨项目");
            nodes.add(createNode(item));
        }
        em.flush(); var all = loadAncestors(nodes); return nodes.stream().map(n -> view(n, all)).toList();
    }
    @Transactional
    public Map<String, Object> update(Long id, SpaceRequests.Node input) {
        validate(input); ProjectSpace n = get(id); lockProject(n.getProjectId()); em.refresh(n); access.requireReview(n.getProjectId()); version(input.lockVersion(), n.getLockVersion());
        if ("inactive".equals(n.getStatus())) throw new BusinessException(404, "空间已删除");
        if (!n.getProjectId().equals(input.projectId()) || !Objects.equals(n.getParentId(), input.parentId()) || !n.getNodeType().equals(input.nodeType())) throw new BusinessException(400, "空间项目、父节点及类型不可更换");
        String before = n.getCode() + " " + n.getName(); apply(n, input); audit(n.getProjectId(), "编辑空间", "id=" + id + " " + before + " → " + n.getCode() + " " + n.getName()); em.flush(); return view(n);
    }
    @Transactional
    public Map<String, Object> status(Long id, SpaceRequests.Status input) {
        validate(input); ProjectSpace n = get(id); lockProject(n.getProjectId()); em.refresh(n); access.requireReview(n.getProjectId()); version(input.lockVersion(), n.getLockVersion());
        if ("inactive".equals(n.getStatus())) throw new BusinessException(404, "空间已删除");
        n.setStatus(input.status()); audit(n.getProjectId(), "空间状态", "id=" + id + " status=" + input.status()); em.flush(); return view(n);
    }
    @Transactional
    public void delete(Long id, Long version) {
        ProjectSpace n = get(id); lockProject(n.getProjectId()); em.refresh(n); access.requireReview(n.getProjectId()); version(version, n.getLockVersion());
        if (n.isEverReferenced() || em.createQuery("select count(s) from ProjectSpace s where s.parentId=:id and s.status<>'inactive'", Long.class).setParameter("id", id).getSingleResult() > 0)
            throw new BusinessException(409, "空间存在下级或当前/历史引用，请使用停用");
        n.setStatus("inactive"); audit(n.getProjectId(), "删除空空间", "id=" + id);
    }
    /** 返回已校验的路径；保留的旧引用允许停用，新引用必须整条祖先链启用。历史合并超过 50 个时只允许原样保留或减少。 */
    @Transactional
    public Map<Long, String> bind(Long projectId, Collection<Long> ids, Set<Long> previous) {
        if (ids == null || ids.stream().anyMatch(id -> id == null || id <= 0 || id > 9007199254740991L)
                || (ids.size() > 50 && !previous.containsAll(ids))) throw new BusinessException(400, "位置列表无效，新增关联最多 50 项；历史超限位置只能保留或减少");
        lockProject(projectId);
        Map<Long, String> result = new TreeMap<>();
        if (ids.isEmpty()) return result;
        List<ProjectSpace> nodes = em.createQuery("select s from ProjectSpace s where s.id in :ids", ProjectSpace.class).setParameter("ids", new HashSet<>(ids)).getResultList();
        if (nodes.size() != new HashSet<>(ids).size()) throw new BusinessException(400, "选择的位置不存在");
        var all = loadAncestors(nodes);
        for (ProjectSpace n : nodes) {
            if (!projectId.equals(n.getProjectId()) || "inactive".equals(n.getStatus())) throw new BusinessException(400, "位置不属于当前项目或已删除");
            if (!previous.contains(n.getId()) && !effectiveActive(n, all)) throw new BusinessException(400, "位置或上级已停用，请移除此位置后重试：" + n.getCode());
            n.setEverReferenced(true); result.put(n.getId(), fullPath(n, all));
        }
        return result;
    }
    public List<Long> range(Long projectId, Long id, String scope) {
        access.requireRead(projectId);
        if (!Set.of("self", "subtree", "ancestors").contains(scope)) throw new BusinessException(400, "空间范围无效");
        if (id == null) return em.createQuery("select s.id from ProjectSpace s where s.projectId=:pid and s.status<>'inactive'", Long.class).setParameter("pid", projectId).getResultList();
        ProjectSpace n = get(id); if (!projectId.equals(n.getProjectId())) throw new BusinessException(400, "空间不属于当前项目");
        if ("self".equals(scope)) return List.of(id);
        if ("ancestors".equals(scope)) return pathIds(n).stream().filter(p -> !p.equals(id)).toList();
        return em.createQuery("select s.id from ProjectSpace s where s.projectId=:pid and s.idPath like :path and s.status<>'inactive'", Long.class).setParameter("pid", projectId).setParameter("path", n.getIdPath() + "%").getResultList();
    }
    public void audit(Long projectId, String action, String detail) {
        OperationLog log = new OperationLog(); log.setModule("建筑详情管理"); log.setAction(action); log.setUserId(access.currentUser().getId()); log.setDetail("projectId=" + projectId + ", " + detail); em.persist(log);
    }
}
