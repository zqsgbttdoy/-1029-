package com.supervision.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.supervision.common.AuthContext;
import com.supervision.common.PageResult;
import com.supervision.common.PageUtils;
import com.supervision.dto.SafetyInspectionDTO;
import com.supervision.entity.Project;
import com.supervision.entity.OperationLog;
import com.supervision.entity.SafetyInspection;
import com.supervision.entity.User;
import com.supervision.exception.BusinessException;
import com.supervision.repository.ProjectRepository;
import com.supervision.repository.SafetyInspectionRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.core.io.ClassPathResource;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.io.IOException;
import java.io.InputStream;
import java.util.Collection;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** 安责险独立问卷：题库只读，保存时锁定题目与答案快照。 */
@Service
@RequiredArgsConstructor
public class SafetyInspectionService {

    private final SafetyInspectionRepository repository;
    private final ProjectRepository projectRepository;
    private final ProjectAccessService access;
    private final AttachmentAccessService attachmentAccess;
    private final PagePermissionService pagePermissions;
    private final OperationLogService operationLogs;
    private final ObjectMapper objectMapper;
    private JsonNode questionBank;

    /** 安责险巡检全部端点（模板/列表/详情/创建/签字/导出/删除）统一受管账号页面权限守卫，口径与通知单/联系单一致。 */
    private void requirePagePermission() {
        pagePermissions.requireForManagedUser(PagePermissionService.SAFETY_INSPECTION, "没有安责险巡检访问权限");
    }

    private synchronized JsonNode bank() {
        if (questionBank == null) {
            try (InputStream input = new ClassPathResource("safety-inspection-questions.json").getInputStream()) {
                questionBank = objectMapper.readTree(input);
            } catch (IOException e) {
                throw new IllegalStateException("安责险巡检题库加载失败", e);
            }
        }
        return questionBank;
    }

    public List<JsonNode> templates() {
        requirePagePermission();
        List<JsonNode> result = new java.util.ArrayList<>();
        bank().get("categories").forEach(category -> {
            ObjectNode item = ((ObjectNode) category).deepCopy();
            item.remove("questions");
            item.put("questionCount", category.get("questions").size());
            result.add(item);
        });
        return result;
    }

    public JsonNode template(String code) {
        requirePagePermission();
        for (JsonNode category : bank().get("categories")) {
            if (category.get("code").asText().equals(code)) return category;
        }
        throw new BusinessException(404, "巡检分类不存在");
    }

    public PageResult<SafetyInspection> list(int pageNum, int pageSize, Long projectId, String categoryCode, String keyword, boolean mine) {
        requirePagePermission();
        pageNum = PageUtils.normalizePageNum(pageNum);
        pageSize = PageUtils.normalizePageSize(pageSize);
        if (projectId != null) access.requireCategory(projectId, ProjectAccessService.SAFETY_INSURANCE);
        if (categoryCode != null && !categoryCode.isBlank()) template(categoryCode);
        String keywordValue = keyword == null ? "" : keyword.trim();
        if (keywordValue.length() > 100) throw new BusinessException(400, "关键词不能超过100字");
        Specification<SafetyInspection> spec = (root, query, cb) -> {
            var predicates = new java.util.ArrayList<jakarta.persistence.criteria.Predicate>();
            predicates.add(access.scopeOrUnassigned(root, cb, ProjectAccessService.SAFETY_INSURANCE));
            if (projectId != null) predicates.add(cb.equal(root.get("projectId"), projectId));
            if (categoryCode != null && !categoryCode.isBlank()) {
                predicates.add(cb.equal(root.get("categoryCode"), categoryCode));
            }
            if (!keywordValue.isEmpty()) {
                String pattern = "%" + keywordValue.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
                predicates.add(cb.or(cb.like(root.get("title"), pattern), cb.like(root.get("location"), pattern),
                        cb.like(root.get("inspector"), pattern)));
            }
            if (mine) predicates.add(cb.equal(root.get("creatorId"), AuthContext.getUserId()));
            return cb.and(predicates.toArray(jakarta.persistence.criteria.Predicate[]::new));
        };
        Page<SafetyInspection> page = repository.findAll(spec,
                PageRequest.of(pageNum - 1, pageSize, Sort.by(Sort.Direction.DESC, "inspectionTime", "id")));
        fillProjectNames(page.getContent());
        return new PageResult<>(page.getContent(), page.getTotalElements(), pageNum, pageSize);
    }

    public SafetyInspection getById(Long id) {
        requirePagePermission();
        SafetyInspection record = repository.findById(id).orElseThrow(() -> new BusinessException(404, "安责险巡检记录不存在"));
        if (record.getProjectId() != null) access.requireCategory(record.getProjectId(), ProjectAccessService.SAFETY_INSURANCE);
        fillProjectNames(List.of(record));
        return record;
    }

    private void fillProjectNames(Collection<SafetyInspection> records) {
        Set<Long> ids = new HashSet<>();
        records.forEach(record -> { if (record.getProjectId() != null) ids.add(record.getProjectId()); });
        if (ids.isEmpty()) return;
        Map<Long, String> names = new HashMap<>();
        projectRepository.findAllById(ids).forEach(project -> names.put(project.getId(), project.getName()));
        records.forEach(record -> record.setProjectName(names.get(record.getProjectId())));
    }

    @Transactional
    public SafetyInspection create(SafetyInspectionDTO dto) {
        requirePagePermission();
        User user = access.currentUser();
        Project project = access.requireCategory(dto.getProjectId(), ProjectAccessService.SAFETY_INSURANCE);
        validateStartEvidence(dto.getStartEvidence());
        JsonNode category = template(dto.getCategoryCode());
        JsonNode questions = category.get("questions");
        Map<String, SafetyInspectionDTO.Answer> answers = new HashMap<>();
        Set<String> questionIds = new HashSet<>();
        questions.forEach(question -> questionIds.add(question.get("id").asText()));
        for (SafetyInspectionDTO.Answer answer : dto.getAnswers()) {
            if (!questionIds.contains(answer.getQuestionId())) {
                throw new BusinessException(400, "检查项编号无效：" + answer.getQuestionId());
            }
            if (answers.putIfAbsent(answer.getQuestionId(), answer) != null) {
                throw new BusinessException(400, "检查项答案重复：" + answer.getQuestionId());
            }
        }

        ArrayNode snapshots = objectMapper.createArrayNode();
        Set<String> allowed = new HashSet<>();
        category.get("options").forEach(option -> allowed.add(option.get("value").asText()));
        int hazardCount = 0, majorCount = 0, naCount = 0;
        for (JsonNode question : questions) {
            String id = question.get("id").asText();
            SafetyInspectionDTO.Answer answer = answers.get(id);
            String answerValue = answer == null || answer.getAnswer() == null ? "" : answer.getAnswer().trim();
            if (!answerValue.isEmpty() && !allowed.contains(answerValue)) throw new BusinessException(400, "检查项答案无效：" + id);
            String note = answer == null || answer.getNote() == null ? "" : answer.getNote().trim();
            if (note.length() > 500) throw new BusinessException(400, "单项说明不能超过500字");
            boolean hazard = "hazard".equals(answerValue) || "no".equals(answerValue);
            SafetyInspectionDTO.EvidencePhoto photo = answer == null ? null : answer.getPhoto();
            if (photo != null && !hazard) throw new BusinessException(400, "仅存在隐患的检查项可以上传证明照片：" + id);
            validatePhoto(photo);
            boolean major = hazard && "重大".equals(question.get("riskLevel").asText());
            if (hazard) hazardCount++;
            if (major) majorCount++;
            if ("na".equals(answerValue)) naCount++;
            ObjectNode snapshot = objectMapper.createObjectNode();
            snapshot.put("questionId", id);
            snapshot.put("serial", question.get("serial").asInt());
            snapshot.put("major", question.get("major").asText());
            snapshot.put("minor", question.get("minor").asText());
            snapshot.put("content", question.get("content").asText());
            snapshot.put("basis", question.get("basis").asText());
            snapshot.put("riskLevel", question.get("riskLevel").asText());
            snapshot.put("answer", answerValue);
            snapshot.put("answerLabel", answerValue.isEmpty() ? "未作答" : label(category, answerValue));
            snapshot.put("hazard", hazard);
            snapshot.put("note", note);
            if (photo != null) snapshot.set("photo", objectMapper.valueToTree(photo));
            snapshots.add(snapshot);
        }

        SafetyInspection record = new SafetyInspection();
        record.setTitle(dto.getTitle().trim());
        record.setProjectId(project.getId());
        record.setProjectName(project.getName());
        record.setCategoryCode(dto.getCategoryCode());
        record.setCategoryName(category.get("name").asText());
        record.setInspectionTime(dto.getInspectionTime());
        record.setLocation(trimToNull(dto.getLocation(), 200));
        record.setInspector(dto.getInspector().trim());
        record.setRemark(trimToNull(dto.getRemark(), 1000));
        SafetyInspectionDTO.EvidencePhoto startPhoto = dto.getStartEvidence().getPhoto();
        record.setStartPhotoUrl(attachmentAccess.normalize(startPhoto.getUrl()));
        record.setStartPhotoName(startPhoto.getName().trim());
        record.setLatitude(dto.getStartEvidence().getLatitude());
        record.setLongitude(dto.getStartEvidence().getLongitude());
        record.setLocationAccuracy(dto.getStartEvidence().getAccuracy());
        record.setLocationCapturedAt(dto.getStartEvidence().getCapturedAt());
        record.setAnswersJson(objectMapper.valueToTree(snapshots).toString());
        record.setTotalCount(questions.size());
        record.setHazardCount(hazardCount);
        record.setMajorCount(majorCount);
        record.setNaCount(naCount);
        record.setCreatorId(user.getId());
        record.setCreatorName(user.getName());
        applyInspectorSignature(record, dto.getInspectorSignature());
        ArrayNode photos = objectMapper.createArrayNode();
        photos.add(objectMapper.valueToTree(startPhoto));
        photos.add(objectMapper.valueToTree(dto.getInspectorSignature()));
        for (JsonNode answer : snapshots) {
            if (answer.has("photo")) photos.add(answer.get("photo"));
        }
        attachmentAccess.bind(project.getId(), photos.toString(), null);
        return repository.save(record);
    }

    @Transactional
    public SafetyInspection updateAnswers(Long id, SafetyInspectionDTO.UpdateAnswersRequest request) {
        requirePagePermission();
        SafetyInspection record = getById(id);
        User user = access.currentUser();
        if (!record.getCreatorId().equals(user.getId()) && !access.isAdmin()) {
            throw new BusinessException(403, "仅记录创建人或管理员可以修改巡检问卷");
        }
        JsonNode category = template(record.getCategoryCode());
        ArrayNode original;
        try {
            JsonNode parsed = objectMapper.readTree(record.getAnswersJson());
            if (parsed == null || !parsed.isArray()) throw new IllegalArgumentException();
            original = (ArrayNode) parsed;
        } catch (Exception e) {
            throw new BusinessException(409, "历史问卷数据异常，无法修改");
        }

        Map<String, JsonNode> questions = new LinkedHashMap<>();
        for (JsonNode question : original) {
            String questionId = question.path("questionId").asText();
            if (questionId.isBlank() || questions.putIfAbsent(questionId, question) != null) {
                throw new BusinessException(409, "历史问卷数据异常，无法修改");
            }
        }
        Map<String, SafetyInspectionDTO.Answer> submitted = new HashMap<>();
        for (SafetyInspectionDTO.Answer answer : request.getAnswers()) {
            if (!questions.containsKey(answer.getQuestionId())) {
                throw new BusinessException(400, "检查项编号无效：" + answer.getQuestionId());
            }
            if (submitted.putIfAbsent(answer.getQuestionId(), answer) != null) {
                throw new BusinessException(400, "检查项答案重复：" + answer.getQuestionId());
            }
        }
        if (submitted.size() != questions.size()) {
            throw new BusinessException(400, "请提交完整问卷，未作答项目请保留空答案");
        }

        Set<String> allowed = new HashSet<>();
        category.get("options").forEach(option -> allowed.add(option.get("value").asText()));
        ArrayNode snapshots = objectMapper.createArrayNode();
        ArrayNode photos = objectMapper.createArrayNode();
        List<String> changed = new ArrayList<>();
        int hazardCount = 0, majorCount = 0, naCount = 0;
        for (JsonNode question : original) {
            String questionId = question.get("questionId").asText();
            SafetyInspectionDTO.Answer answer = submitted.get(questionId);
            String answerValue = answer == null || answer.getAnswer() == null ? "" : answer.getAnswer().trim();
            if (!answerValue.isEmpty() && !allowed.contains(answerValue)) throw new BusinessException(400, "检查项答案无效：" + questionId);
            String note = answer == null || answer.getNote() == null ? "" : answer.getNote().trim();
            if (note.length() > 500) throw new BusinessException(400, "单项说明不能超过500字");
            boolean hazard = "hazard".equals(answerValue) || "no".equals(answerValue);
            SafetyInspectionDTO.EvidencePhoto photo = answer == null ? null : answer.getPhoto();
            if (photo != null && !hazard) throw new BusinessException(400, "仅存在隐患的检查项可以上传证明照片：" + questionId);
            validatePhoto(photo);
            boolean major = hazard && "重大".equals(question.get("riskLevel").asText());
            if (hazard) hazardCount++;
            if (major) majorCount++;
            if ("na".equals(answerValue)) naCount++;
            ObjectNode snapshot = ((ObjectNode) question).deepCopy();
            snapshot.put("answer", answerValue);
            snapshot.put("answerLabel", answerValue.isEmpty() ? "未作答" : label(category, answerValue));
            snapshot.put("hazard", hazard);
            snapshot.put("note", note);
            snapshot.remove("photo");
            if (photo != null) {
                snapshot.set("photo", objectMapper.valueToTree(photo));
                photos.add(objectMapper.valueToTree(photo));
            }
            snapshots.add(snapshot);
            if (!snapshot.equals(question)) changed.add(questionId);
        }

        record.setAnswersJson(snapshots.toString());
        record.setHazardCount(hazardCount);
        record.setMajorCount(majorCount);
        record.setNaCount(naCount);
        SafetyInspection saved = repository.save(record);
        if (record.getProjectId() != null && photos.size() > 0) {
            attachmentAccess.bind(record.getProjectId(), photos.toString(), null);
        }
        OperationLog log = new OperationLog();
        log.setModule("安责险巡检");
        log.setAction("修改巡检问卷");
        log.setUserId(user.getId());
        log.setUserName(user.getName());
        log.setDetail("inspectionId=" + id + ", changedCount=" + changed.size() + ", changedQuestionIds=" + String.join(",", changed));
        operationLogs.save(log);
        return saved;
    }

    private void validateSignature(SafetyInspectionDTO.Signature signature) {
        if (signature == null) throw new BusinessException(400, "请完成签字确认");
        String url = attachmentAccess.normalize(signature.getUrl());
        if (!url.matches("^/api/uploads/[0-9]{8}/[a-zA-Z0-9_-]+\\.png$")) {
            throw new BusinessException(400, "签字图片须为 PNG 格式");
        }
        if (signature.getSize() == null || signature.getSize() <= 0 || signature.getSize() > 5L * 1024 * 1024) {
            throw new BusinessException(400, "签字图片大小无效");
        }
    }

    private void applyInspectorSignature(SafetyInspection record, SafetyInspectionDTO.Signature signature) {
        validateSignature(signature);
        record.setInspectorSignatureUrl(attachmentAccess.normalize(signature.getUrl()));
        record.setInspectorSignatureName(signature.getName().trim());
        record.setInspectorSignedAt(java.time.LocalDateTime.now());
    }

    public void requireInspectorSignature(SafetyInspection record) {
        if (record.getInspectorSignedAt() == null || record.getInspectorSignatureUrl() == null
                || record.getInspectorSignatureUrl().isBlank()) {
            throw new BusinessException(400, "请先完成检查人签字确认，再导出检查表或服务告知单");
        }
    }

    @Transactional
    public SafetyInspection signInspector(Long id, SafetyInspectionDTO.Signature signature) {
        requirePagePermission();
        SafetyInspection record = requireEditable(id);
        applyInspectorSignature(record, signature);
        if (record.getProjectId() != null) {
            attachmentAccess.bind(record.getProjectId(), objectMapper.valueToTree(List.of(signature)).toString(), null);
        }
        return repository.save(record);
    }

    @Transactional
    public SafetyInspection signCustomer(Long id, SafetyInspectionDTO.CustomerSignatureRequest request) {
        requirePagePermission();
        SafetyInspection record = requireEditable(id);
        requireInspectorSignature(record);
        validateSignature(request.getSignature());
        if (request.getCustomerName() == null || request.getCustomerName().trim().isEmpty()
                || request.getCustomerName().trim().length() > 200) {
            throw new BusinessException(400, "请填写有效的企业/项目名称");
        }
        record.setCustomerName(request.getCustomerName().trim());
        record.setCustomerSignatureUrl(attachmentAccess.normalize(request.getSignature().getUrl()));
        record.setCustomerSignatureName(request.getSignature().getName().trim());
        record.setCustomerSignedAt(java.time.LocalDateTime.now());
        if (record.getProjectId() != null) {
            attachmentAccess.bind(record.getProjectId(), objectMapper.valueToTree(List.of(request.getSignature())).toString(), null);
        }
        return repository.save(record);
    }

    private SafetyInspection requireEditable(Long id) {
        SafetyInspection record = getById(id);
        if (!record.getCreatorId().equals(AuthContext.getUserId()) && !access.isAdmin()) {
            throw new BusinessException(403, "仅记录创建人或管理员可以签字");
        }
        return record;
    }

    private void validateStartEvidence(SafetyInspectionDTO.StartEvidence evidence) {
        if (evidence == null) throw new BusinessException(400, "请先拍摄现场照片");
        if (evidence.getPhoto() == null) throw new BusinessException(400, "请先拍摄现场照片");
        validatePhoto(evidence.getPhoto());
        boolean noLocation = evidence.getLatitude() == null && evidence.getLongitude() == null
                && evidence.getAccuracy() == null && evidence.getCapturedAt() == null;
        if (noLocation) return;
        if (evidence.getLatitude() == null || evidence.getLongitude() == null || evidence.getAccuracy() == null
                || evidence.getCapturedAt() == null || !Double.isFinite(evidence.getLatitude())
                || !Double.isFinite(evidence.getLongitude()) || !Double.isFinite(evidence.getAccuracy())
                || Math.abs(evidence.getLatitude()) > 90 || Math.abs(evidence.getLongitude()) > 180
                || evidence.getAccuracy() < 0 || evidence.getAccuracy() > 100000) {
            throw new BusinessException(400, "现场定位信息无效，请重新获取定位");
        }
        if (evidence.getCapturedAt().isAfter(java.time.LocalDateTime.now().plusMinutes(5))) {
            throw new BusinessException(400, "定位采集时间无效，请重新获取定位");
        }
    }

    private void validatePhoto(SafetyInspectionDTO.EvidencePhoto photo) {
        if (photo == null) return;
        String url = attachmentAccess.normalize(photo.getUrl());
        if (!url.matches("^/api/uploads/[0-9]{8}/[a-zA-Z0-9_-]+\\.(?i:jpg|jpeg|png|gif|bmp)$")) {
            throw new BusinessException(400, "证明照片格式无效");
        }
        if (photo.getSize() == null || photo.getSize() <= 0 || photo.getSize() > 20L * 1024 * 1024) {
            throw new BusinessException(400, "证明照片大小无效");
        }
    }

    private String label(JsonNode category, String value) {
        for (JsonNode option : category.get("options")) {
            if (option.get("value").asText().equals(value)) return option.get("label").asText();
        }
        return value;
    }

    private String trimToNull(String value, int max) {
        if (value == null) return null;
        String trimmed = value.trim();
        if (trimmed.length() > max) throw new BusinessException(400, "填写内容超出长度限制");
        return trimmed.isEmpty() ? null : trimmed;
    }

    @Transactional
    public void delete(Long id) {
        requirePagePermission();
        SafetyInspection record = getById(id);
        if (!record.getCreatorId().equals(AuthContext.getUserId()) && !access.isAdmin()) {
            throw new BusinessException(403, "仅记录创建人或管理员可以删除");
        }
        repository.delete(record);
    }
}
