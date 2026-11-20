package com.supervision.controller;

import com.supervision.common.ApiResponse;
import com.supervision.dto.SpaceRequests;
import com.supervision.service.*;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;
import java.time.LocalDate;

@RestController
@RequestMapping("/project-spaces")
@RequiredArgsConstructor
public class ProjectSpaceController {
    private final ProjectSpaceService spaces;
    private final SpaceQueryService queries;

    @GetMapping
    public ApiResponse<?> list(@RequestParam Long projectId, @RequestParam(required = false) Long parentId,
            @RequestParam(required = false) String keyword, @RequestParam(defaultValue = "false") boolean selectable,
            @RequestParam(defaultValue = "1") int pageNum, @RequestParam(defaultValue = "50") int pageSize) {
        var result = spaces.list(projectId, parentId, keyword, false, selectable, pageNum, pageSize);
        if (!selectable) queries.fillCounts(result.getList()); return ApiResponse.success(result);
    }
    @GetMapping("/search")
    public ApiResponse<?> search(@RequestParam Long projectId, @RequestParam(required = false) String keyword,
            @RequestParam(defaultValue = "false") boolean selectable, @RequestParam(defaultValue = "1") int pageNum, @RequestParam(defaultValue = "50") int pageSize) {
        var result = spaces.list(projectId, null, keyword, true, selectable, pageNum, pageSize);
        if (!selectable) queries.fillCounts(result.getList()); return ApiResponse.success(result);
    }
    @GetMapping("/{id}") public ApiResponse<?> get(@PathVariable Long id) { return ApiResponse.success(spaces.view(spaces.get(id))); }
    @GetMapping("/{id}/path") public ApiResponse<?> path(@PathVariable Long id) { return ApiResponse.success(spaces.path(id)); }
    @GetMapping("/summary") public ApiResponse<?> rootSummary(@RequestParam Long projectId) { return ApiResponse.success(queries.summary(projectId, null)); }
    @GetMapping("/{id}/summary") public ApiResponse<?> summary(@PathVariable Long id) { return ApiResponse.success(queries.summary(spaces.get(id).getProjectId(), id)); }
    @PostMapping public ApiResponse<?> create(@Valid @RequestBody SpaceRequests.Node input) { return ApiResponse.success(spaces.create(input)); }
    @PostMapping("/batch") public ApiResponse<?> batch(@Valid @RequestBody SpaceRequests.Batch input) { return ApiResponse.success(spaces.batch(input)); }
    @PutMapping("/{id}") public ApiResponse<?> update(@PathVariable Long id, @Valid @RequestBody SpaceRequests.Node input) { return ApiResponse.success(spaces.update(id, input)); }
    @PutMapping("/{id}/status") public ApiResponse<?> status(@PathVariable Long id, @Valid @RequestBody SpaceRequests.Status input) { return ApiResponse.success(spaces.status(id, input)); }
    @DeleteMapping("/{id}") public ApiResponse<?> delete(@PathVariable Long id, @RequestParam Long lockVersion) { spaces.delete(id, lockVersion); return ApiResponse.success(null); }
    @GetMapping({"/{id}/inspection-problems", "/inspection-problems"})
    public ApiResponse<?> problems(@PathVariable(required = false) Long id, @RequestParam(required = false) Long projectId,
            @RequestParam(defaultValue = "subtree") String scope, @RequestParam(required = false) String keyword, @RequestParam(required = false) Long foundById,
            @RequestParam(required = false) LocalDate from, @RequestParam(required = false) LocalDate to,
            @RequestParam(defaultValue = "1") int pageNum, @RequestParam(defaultValue = "20") int pageSize) {
        Long pid = id == null ? projectId : spaces.get(id).getProjectId();
        return ApiResponse.success(queries.problems(pid, id, scope, keyword, foundById, from, to, pageNum, pageSize));
    }
}
