package com.supervision.controller;

import com.supervision.common.ApiResponse;
import com.supervision.dto.SpaceRequests;
import com.supervision.service.SpaceDocumentService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;
import java.time.LocalDate;

@RestController
@RequestMapping("/space-documents")
@RequiredArgsConstructor
public class SpaceDocumentController {
    private final SpaceDocumentService documents;
    @GetMapping
    public ApiResponse<?> list(@RequestParam Long projectId, @RequestParam(required = false) Long spaceId,
            @RequestParam(defaultValue = "subtree") String scope, @RequestParam(required = false) String name, @RequestParam(required = false) String category,
            @RequestParam(required = false) LocalDate from, @RequestParam(required = false) LocalDate to,
            @RequestParam(defaultValue = "1") int pageNum, @RequestParam(defaultValue = "20") int pageSize) {
        return ApiResponse.success(documents.list(projectId, spaceId, scope, name, category, from, to, pageNum, pageSize));
    }
    @GetMapping("/{id}") public ApiResponse<?> get(@PathVariable Long id) { return ApiResponse.success(documents.view(documents.get(id))); }
    @PostMapping public ApiResponse<?> create(@Valid @RequestBody SpaceRequests.Document input, @RequestHeader(value = "Idempotency-Key", required = false) String key) { return ApiResponse.success(documents.create(input, key)); }
    @PutMapping("/{id}") public ApiResponse<?> update(@PathVariable Long id, @Valid @RequestBody SpaceRequests.Document input) { return ApiResponse.success(documents.update(id, input)); }
    @DeleteMapping("/{id}") public ApiResponse<?> delete(@PathVariable Long id, @RequestParam Long lockVersion) { documents.delete(id, lockVersion); return ApiResponse.success(null); }
}
