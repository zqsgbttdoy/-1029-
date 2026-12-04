package com.supervision.controller;

import com.supervision.common.ApiResponse;
import com.supervision.common.PageResult;
import com.supervision.dto.SafetyInspectionDTO;
import com.supervision.entity.SafetyInspection;
import com.supervision.service.SafetyInspectionService;
import jakarta.validation.Valid;
import lombok.AllArgsConstructor;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/safety-inspections")
@AllArgsConstructor
public class SafetyInspectionController {

    private final SafetyInspectionService safetyInspectionService;
    private final com.supervision.service.SafetyInspectionExcelService excelService;
    private final com.supervision.service.SafetyInspectionNoticeExporter noticeExporter;

    @GetMapping("/templates")
    public ApiResponse<Object> templates() {
        return ApiResponse.success(safetyInspectionService.templates());
    }

    @GetMapping("/templates/{code}")
    public ApiResponse<Object> template(@PathVariable String code) {
        return ApiResponse.success(safetyInspectionService.template(code));
    }

    @GetMapping
    public ApiResponse<PageResult<SafetyInspection>> list(
            @RequestParam(defaultValue = "1") int pageNum,
            @RequestParam(defaultValue = "10") int pageSize,
            @RequestParam(required = false) Long projectId,
            @RequestParam(required = false) String categoryCode,
            @RequestParam(required = false) String keyword,
            @RequestParam(defaultValue = "false") boolean mine) {
        return ApiResponse.success(safetyInspectionService.list(pageNum, pageSize, projectId, categoryCode, keyword, mine));
    }

    @GetMapping("/{id}")
    public ApiResponse<SafetyInspection> getById(@PathVariable Long id) {
        return ApiResponse.success(safetyInspectionService.getById(id));
    }

    @GetMapping("/{id}/export")
    public org.springframework.http.ResponseEntity<byte[]> export(@PathVariable Long id) {
        SafetyInspection record = safetyInspectionService.getById(id);
        safetyInspectionService.requireInspectorSignature(record);
        byte[] content = excelService.export(record);
        return file(content, filename(record, "安责险隐患排查检查清单", "xlsx"),
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    }

    @GetMapping("/{id}/service-notice")
    public org.springframework.http.ResponseEntity<byte[]> serviceNotice(@PathVariable Long id) {
        SafetyInspection record = safetyInspectionService.getById(id);
        safetyInspectionService.requireInspectorSignature(record);
        byte[] content = noticeExporter.export(record);
        return file(content, filename(record, "安责险服务告知单", "docx"),
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    }

    @PutMapping("/{id}/answers")
    public ApiResponse<SafetyInspection> updateAnswers(@PathVariable Long id,
            @Valid @RequestBody SafetyInspectionDTO.UpdateAnswersRequest request) {
        return ApiResponse.success(safetyInspectionService.updateAnswers(id, request));
    }

    @PostMapping("/{id}/inspector-signature")
    public ApiResponse<SafetyInspection> signInspector(@PathVariable Long id,
            @Valid @RequestBody SafetyInspectionDTO.Signature signature) {
        return ApiResponse.success(safetyInspectionService.signInspector(id, signature));
    }

    @PostMapping("/{id}/customer-signature")
    public ApiResponse<SafetyInspection> signCustomer(@PathVariable Long id,
            @Valid @RequestBody SafetyInspectionDTO.CustomerSignatureRequest request) {
        return ApiResponse.success(safetyInspectionService.signCustomer(id, request));
    }

    private org.springframework.http.ResponseEntity<byte[]> file(byte[] content, String filename, String contentType) {
        return org.springframework.http.ResponseEntity.ok()
                .contentType(org.springframework.http.MediaType.parseMediaType(contentType))
                .header("Cache-Control", "private, no-store")
                .header("X-Content-Type-Options", "nosniff")
                .header("Content-Disposition", org.springframework.http.ContentDisposition.attachment()
                        .filename(filename, java.nio.charset.StandardCharsets.UTF_8).build().toString())
                .body(content);
    }

    private String filename(SafetyInspection record, String label, String suffix) {
        return record.getTitle().replaceAll("[\\/:*?\"<>|]", "_") + "-" + label + "." + suffix;
    }

    @PostMapping
    public ApiResponse<SafetyInspection> create(@Valid @RequestBody SafetyInspectionDTO dto) {
        return ApiResponse.success(safetyInspectionService.create(dto));
    }

    @DeleteMapping("/{id}")
    public ApiResponse<Void> delete(@PathVariable Long id) {
        safetyInspectionService.delete(id);
        return ApiResponse.success(null);
    }
}
