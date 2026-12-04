package com.supervision.controller;

import com.supervision.common.ApiResponse;
import com.supervision.dto.InspectionProblemStatisticsDtos.Filter;
import com.supervision.exception.BusinessException;
import com.supervision.service.InspectionProblemStatisticsService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.*;
import org.springframework.validation.BindingResult;
import org.springframework.web.bind.annotation.*;
import java.nio.charset.StandardCharsets;

@RestController
@RequestMapping("/statistics/inspection-problems")
@RequiredArgsConstructor
public class InspectionProblemStatisticsController {
    private final InspectionProblemStatisticsService statistics;
    private Filter checked(Filter filter, BindingResult binding) {
        if (binding.hasErrors()) throw new BusinessException(400, "统计参数格式无效，请检查日期、编号及分页");
        return filter;
    }
    @GetMapping("/options")
    public ApiResponse<?> options(@ModelAttribute Filter filter, BindingResult binding) {
        return ApiResponse.success(statistics.options(checked(filter, binding)));
    }
    @GetMapping("/overview")
    public ApiResponse<?> overview(@ModelAttribute Filter filter, BindingResult binding) {
        return ApiResponse.success(statistics.overview(checked(filter, binding)));
    }
    @GetMapping("/problems")
    public ApiResponse<?> problems(@ModelAttribute Filter filter, BindingResult binding) {
        return ApiResponse.success(statistics.problems(checked(filter, binding)));
    }
    @GetMapping("/export")
    public ResponseEntity<byte[]> export(@ModelAttribute Filter filter, BindingResult binding,
                                         @RequestParam(defaultValue = "details") String scope) {
        var result = statistics.export(checked(filter, binding), scope);
        return ResponseEntity.ok().contentType(new MediaType("text", "csv", StandardCharsets.UTF_8))
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment().filename(result.filename(), StandardCharsets.UTF_8).build().toString())
                .header(HttpHeaders.CACHE_CONTROL, "no-store").body(result.bytes());
    }
}
