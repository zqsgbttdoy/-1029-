package com.supervision.service;

import com.supervision.common.PageResult;
import com.supervision.common.PageUtils;
import com.supervision.dto.ReplyDTO;
import com.supervision.dto.WorkContactDTO;
import com.supervision.entity.WorkContact;
import com.supervision.exception.BusinessException;
import com.supervision.repository.WorkContactRepository;
import jakarta.persistence.criteria.Predicate;
import lombok.AllArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;

@Service
@Transactional
@AllArgsConstructor
public class WorkContactService {

    private static final java.util.Set<String> CONTENT_LOCKED_STATUSES =
            java.util.Set.of("issued", "sent", "overdue", "responded", "replied", "verified");

    private final WorkContactRepository workContactRepository;
    private final ProjectAccessService access;
    private final AttachmentAccessService attachmentAccess;
    private final DiaryReferenceService diaryReferences;
    private final DiaryResourceResolver diaryResources;
    private final PagePermissionService pagePermissions;

    private WorkContact locked(Long id) {
        WorkContact record = (WorkContact) diaryResources.load("work-contacts", id, true);
        diaryResources.requireVisible("work-contacts", record);
        return record;
    }

    public PageResult<WorkContact> list(int pageNum, int pageSize, Long projectId, String code, String status) {
        if (projectId != null) access.requireCategory(projectId, ProjectAccessService.SUPERVISION);
        pageNum = PageUtils.normalizePageNum(pageNum);
        pageSize = PageUtils.normalizePageSize(pageSize);
        Specification<WorkContact> spec = (root, query, cb) -> {
            List<Predicate> predicates = new ArrayList<>();
            predicates.add(access.scope(root, cb, ProjectAccessService.SUPERVISION));
            if (projectId != null) {
                predicates.add(cb.equal(root.get("projectId"), projectId));
            }
            if (code != null && !code.isEmpty()) {
                predicates.add(cb.like(root.get("code"), "%" + code + "%"));
            }
            if (status != null && !status.isEmpty()) {
                predicates.add(cb.equal(root.get("status"), status));
            } else {
                predicates.add(cb.notEqual(root.get("status"), "inactive"));
            }
            return cb.and(predicates.toArray(new Predicate[0]));
        };
        Page<WorkContact> page = workContactRepository.findAll(spec,
                PageRequest.of(pageNum - 1, pageSize, Sort.by(Sort.Direction.DESC, "createTime")));
        return new PageResult<>(page.getContent(), page.getTotalElements(), pageNum, pageSize);
    }

    public WorkContact getById(Long id) {
        WorkContact record = workContactRepository.findById(id)
                .orElseThrow(() -> new BusinessException("工作联系单不存在"));
        access.requireCategory(record.getProjectId(), ProjectAccessService.SUPERVISION);
        return record;
    }

    public WorkContact create(WorkContactDTO dto) {
        access.requireCategory(dto.getProjectId(), ProjectAccessService.SUPERVISION);
        // Major-2：联系单全部写入口与 reply 同一受管账号页面权限守卫。
        pagePermissions.requireForManagedUser(PagePermissionService.WORK_CONTACT, "没有工作联系单写入权限");
        attachmentAccess.bind(dto.getProjectId(), dto.getPhotos(), dto.getAttachments());
        workContactRepository.findByCode(dto.getCode())
                .filter(e -> !"inactive".equals(e.getStatus()))
                .ifPresent(e -> { throw new BusinessException("编号已存在"); });
        WorkContact workContact = new WorkContact();
        workContact.setCode(dto.getCode());
        workContact.setProjectId(dto.getProjectId());
        workContact.setContactDate(dto.getContactDate());
        workContact.setDeadlineDate(dto.getDeadlineDate());
        workContact.setAuthorId(access.currentUser().getId());
        workContact.setTitle(dto.getTitle());
        workContact.setContent(dto.getContent());
        workContact.setPriority(dto.getPriority());
        workContact.setPhotos(dto.getPhotos());
        workContact.setAttachments(dto.getAttachments());
        String initialStatus = dto.getStatus() != null ? dto.getStatus() : "draft";
        // 创建只允许草稿或直接发送；回复/验证等后续状态必须走对应业务流程，禁止创建即终态跳过审批流。
        if (!"draft".equals(initialStatus) && !"sent".equals(initialStatus)) {
            throw new BusinessException(400, "创建工作联系单仅允许 draft/sent 初始状态，当前状态请通过后续流程流转");
        }
        workContact.setStatus(initialStatus);
        return workContactRepository.save(workContact);
    }

    public WorkContact update(Long id, WorkContactDTO dto) {
        WorkContact existing = locked(id);
        access.requireEdit(existing.getProjectId(), existing.getAuthorId());
        pagePermissions.requireForManagedUser(PagePermissionService.WORK_CONTACT, "没有工作联系单写入权限");
        if (!java.util.Objects.equals(dto.getProjectId(), existing.getProjectId())) throw new BusinessException(400, "不可更换记录所属项目");
        attachmentAccess.bind(existing.getProjectId(), dto.getPhotos(), dto.getAttachments());
        // 原件冻结：已发送/已回复/已验证的单据标题与正文不得覆盖；照片附件仅允许追加验证/回复留痕，
        // 禁止替换或删除原始证据，避免绕过审批流篡改既成事实。
        boolean frozen = CONTENT_LOCKED_STATUSES.contains(existing.getStatus());
        if (frozen) {
            requireFrozenText(dto.getTitle(), existing.getTitle(), "标题");
            requireFrozenText(dto.getContent(), existing.getContent(), "正文");
            requireFrozenEvidence(dto.getPhotos(), existing.getPhotos());
            requireFrozenEvidence(dto.getAttachments(), existing.getAttachments());
        }
        if (dto.getCode() != null && !dto.getCode().equals(existing.getCode())) {
            workContactRepository.findByCode(dto.getCode())
                    .filter(e -> !"inactive".equals(e.getStatus()))
                    .ifPresent(e -> { throw new BusinessException("编号已存在"); });
        }
        existing.setCode(dto.getCode());
        existing.setProjectId(dto.getProjectId());
        existing.setContactDate(dto.getContactDate());
        existing.setDeadlineDate(dto.getDeadlineDate());
        existing.setTitle(frozen && dto.getTitle() == null ? existing.getTitle() : dto.getTitle());
        existing.setContent(frozen && dto.getContent() == null ? existing.getContent() : dto.getContent());
        existing.setPriority(dto.getPriority());
        existing.setPhotos(frozen && dto.getPhotos() == null ? existing.getPhotos() : dto.getPhotos());
        existing.setAttachments(frozen && dto.getAttachments() == null ? existing.getAttachments() : dto.getAttachments());
        // 状态流转白名单：只允许草稿→已发送、已发送→已逾期、已回复→已验证，其余跳转一律拒绝。
        if (dto.getStatus() != null && !dto.getStatus().equals(existing.getStatus())) {
            boolean allowed = ("draft".equals(existing.getStatus()) && "sent".equals(dto.getStatus()))
                    || ("sent".equals(existing.getStatus()) && "overdue".equals(dto.getStatus()))
                    || ("replied".equals(existing.getStatus()) && "verified".equals(dto.getStatus()));
            if (!allowed) {
                throw new BusinessException(409, "不允许的状态流转：" + existing.getStatus() + " → " + dto.getStatus());
            }
            existing.setStatus(dto.getStatus());
        }
        diaryReferences.invalidate("work-contacts", existing, false);
        return workContactRepository.save(existing);
    }

    @Transactional
    public void delete(Long id) {
        WorkContact existing = locked(id);
        access.requireEdit(existing.getProjectId(), existing.getAuthorId());
        pagePermissions.requireForManagedUser(PagePermissionService.WORK_CONTACT, "没有工作联系单写入权限");
        existing.setStatus("inactive");
        diaryReferences.invalidate("work-contacts", existing, true);
        workContactRepository.save(existing);
    }

    public WorkContact reply(ReplyDTO dto) {
        WorkContact existing = locked(dto.getId());
        // D04-W 第三方责任人契约：未被授予联系单页面权限的受管外部成员不得代答并改写状态。
        pagePermissions.requireForManagedUser(PagePermissionService.WORK_CONTACT, "没有工作联系单回复权限");
        if (!"sent".equals(existing.getStatus()) && !"overdue".equals(existing.getStatus())) {
            throw new BusinessException("只有已发送或已逾期状态的联系单才能回复");
        }
        existing.setReplyContent(dto.getReplyContent());
        existing.setReplyDate(LocalDate.now());
        existing.setStatus("replied");
        // 回复附件与照片合并进原记录，供详情回显并继续走统一附件授权链。
        existing.setAttachments(attachmentAccess.bindReply(existing.getProjectId(), existing.getAttachments(), dto.getAttachments()));
        existing.setPhotos(attachmentAccess.mergeAttachments(existing.getProjectId(), existing.getPhotos(), dto.getPhotos(), "reply"));
        diaryReferences.invalidate("work-contacts", existing, false);
        return workContactRepository.save(existing);
    }

    public List<WorkContact> findByStatus(String status) {
        return workContactRepository.findAll((root, query, cb) -> cb.and(access.scope(root, cb, ProjectAccessService.SUPERVISION), cb.equal(root.get("status"), status)));
    }

    private static final com.fasterxml.jackson.databind.ObjectMapper EVIDENCE_JSON = new com.fasterxml.jackson.databind.ObjectMapper();

    private void requireFrozenText(String incoming, String original, String label) {
        if (incoming != null && !java.util.Objects.equals(incoming, original))
            throw new BusinessException(409, "已发送或已回复的联系单" + label + "不可覆盖，如需修正请新建修订版本");
    }

    /** 原件证据冻结：原有条目必须全部保留，新增条目仅允许验证/回复留痕（source=verify/reply）。 */
    private void requireFrozenEvidence(String incoming, String original) {
        if (incoming == null || java.util.Objects.equals(incoming, original)) return;
        java.util.Set<String> originalUrls = evidenceUrls(original);
        java.util.Set<String> incomingUrls = new java.util.HashSet<>();
        try {
            com.fasterxml.jackson.databind.JsonNode arr = EVIDENCE_JSON.readTree(incoming);
            if (!arr.isArray()) throw new BusinessException(409, "已发送原件的照片与附件不可替换");
            for (com.fasterxml.jackson.databind.JsonNode item : arr) {
                String url = item.isTextual() ? item.asText() : item.path("url").asText(null);
                if (url == null || url.isEmpty()) throw new BusinessException(409, "已发送原件的照片与附件不可替换");
                incomingUrls.add(url);
                if (!originalUrls.contains(url)) {
                    String source = item.path("source").asText("");
                    if (!"verify".equals(source) && !"reply".equals(source))
                        throw new BusinessException(409, "已发送原件的照片与附件不可替换，仅允许追加验证或回复留痕");
                }
            }
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            throw new BusinessException(409, "已发送原件的照片与附件不可替换");
        }
        if (!incomingUrls.containsAll(originalUrls))
            throw new BusinessException(409, "已发送原件的照片与附件不可删除或替换");
    }

    private java.util.Set<String> evidenceUrls(String json) {
        java.util.Set<String> urls = new java.util.HashSet<>();
        if (json == null || json.isBlank()) return urls;
        try {
            com.fasterxml.jackson.databind.JsonNode arr = EVIDENCE_JSON.readTree(json);
            if (arr.isArray()) for (com.fasterxml.jackson.databind.JsonNode item : arr) {
                String url = item.isTextual() ? item.asText() : item.path("url").asText(null);
                if (url != null && !url.isEmpty()) urls.add(url);
            }
        } catch (Exception ignored) {
            // 原件为非标准 JSON 时按无原条目处理，新增条目仍须带验证/回复留痕标记
        }
        return urls;
    }
}
