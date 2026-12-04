package com.supervision.dto;

import com.fasterxml.jackson.databind.JsonNode;
import com.supervision.exception.BusinessException;
import lombok.Data;
import org.springframework.format.annotation.DateTimeFormat;
import java.time.*;
import java.time.temporal.ChronoUnit;
import java.util.*;

/** 问题分析只读契约；整改数不可从整单状态推断。 */
public final class InspectionProblemStatisticsDtos {
    private InspectionProblemStatisticsDtos() {}
    @Data
    public static class Filter {
        private Long projectId, spaceId, foundById;
        @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) private LocalDate from, to;
        private String granularity = "day", spaceScope = "subtree", spaceLevel = "building", locationMode = "all";
        private String keyword = "", keywordKey = "";
        private boolean includeOwnDrafts, unknownFinder;
        private int pageNum = 1, pageSize = 20;
        public Filter validated() {
            if (from == null && to == null) { to = LocalDate.now(); from = to.minusDays(29); }
            if (from == null || to == null || from.isAfter(to) || ChronoUnit.DAYS.between(from, to) >= 366)
                throw new BusinessException(400, "请提供完整且不超过366天的日期范围");
            if (!Set.of("day", "week", "month").contains(granularity)
                    || !Set.of("self", "subtree").contains(spaceScope)
                    || !Set.of("building", "floor", "room").contains(spaceLevel)
                    || !Set.of("all", "linked", "unlinked").contains(locationMode))
                throw new BusinessException(400, "统计维度参数无效");
            for (Long id : Arrays.asList(projectId, spaceId, foundById))
                if (id != null && (id <= 0 || id > 9007199254740991L)) throw new BusinessException(400, "编号参数无效");
            if (spaceId != null && (projectId == null || "unlinked".equals(locationMode)))
                throw new BusinessException(400, "空间筛选必须选择项目，且不能同时筛选未关联位置");
            if (foundById != null && unknownFinder) throw new BusinessException(400, "发现人筛选冲突");
            keyword = keyword == null ? "" : keyword.strip(); keywordKey = keywordKey == null ? "" : keywordKey.strip();
            if (keyword.length() > 100 || keywordKey.length() > 40) throw new BusinessException(400, "搜索条件过长");
            if (pageNum < 1 || pageNum > 100000 || pageSize < 1 || pageSize > 100) throw new BusinessException(400, "分页参数无效");
            return this;
        }
        public Filter optionsOnly() {
            Filter f = new Filter(); f.projectId = projectId; f.from = from; f.to = to; f.includeOwnDrafts = includeOwnDrafts;
            return f;
        }
    }
    public record RecordRow(Long id, String code, Long projectId, LocalDate date, Long inspectorId, String status, String checklist) {}
    public record LinkRow(Long inspectionId, String itemId, String problemId, Long spaceId) {}
    public record SpaceRow(Long id, Long projectId, Long parentId, String type, String path, String name, String code, String status) {}
    public record Option(Long id, String name) {}
    public record Group(String key, Long id, Long projectId, String name, long problemCount) {}
    public record Ranking(List<Group> rows, int totalGroups, int displayedGroups, int topN) {}
    public record Trend(String bucket, LocalDate from, LocalDate to, long problemCount) {}
    public record Summary(long problemCount, long inspectionsWithProblems, long projectsWithProblems, long knownFinderCount,
                          long unknownFinderProblemCount, long linkedProblemCount, long unlinkedProblemCount, long attachmentCount) {}
    @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.ALWAYS)
    public record Rectification(boolean available, String reason, long withoutDataCount, Long unrectifiedCount,
                                Long rectifiedCount, Double rectificationRate) {}
    public record Meta(Filter normalizedFilters, OffsetDateTime generatedAt, String ruleVersion,
                       Map<String, Long> warnings, long emptyChecklistRecordCount) {}
    public record Keywords(List<Group> rows, long unmatchedCount, long emptyTextCount) {}
    public record Overview(Meta meta, Summary summary, List<Trend> trend, Ranking byProject, Ranking bySpace,
                           Ranking byFinder, Map<String, Long> spaceUnknown, Keywords keywords, Rectification rectification) {}
    public record Problem(Long inspectionId, String inspectionCode, LocalDate inspectionDate, Long projectId, String projectName,
                          Long inspectorId, String inspectorName, String recordStatus, String checkItemId, String checkContent,
                          String checkResult, String problemId, String description, String historicalType, Long foundById,
                          String foundByName, List<Long> spaceIds, JsonNode spaceSnapshots, JsonNode attachments, JsonNode itemPhotos,
                          int attachmentCount, String rectificationStatus, String sourceUrl) {}
    public record Options(List<Option> projects, List<Option> finders, long unknownFinderProblemCount,
                          Object keywordRules, String ruleVersion, Rectification rectification, Meta meta) {}
    public record Export(String filename, byte[] bytes) {}
}
