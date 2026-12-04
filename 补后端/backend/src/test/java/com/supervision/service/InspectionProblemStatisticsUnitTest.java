package com.supervision.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.supervision.dto.InspectionProblemStatisticsDtos.*;
import com.supervision.entity.User;
import com.supervision.exception.BusinessException;
import com.supervision.repository.InspectionProblemStatisticsRepository;
import org.junit.jupiter.api.Test;
import java.time.LocalDate;
import java.util.*;
import java.util.stream.IntStream;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class InspectionProblemStatisticsUnitTest {
    @Test void literalKeywordsNormalizeAndCountEachRuleOnce() {
        var classifier = new InspectionProblemKeywordClassifier();
        assertEquals("abc 空鼓", InspectionProblemKeywordClassifier.normalize("　ＡＢＣ\t\n空鼓　"));
        assertEquals(Set.of("crack", "leak"), classifier.match("无裂缝、无开裂，渗漏已处理；裂缝"));
        assertTrue(classifier.match(".*").isEmpty()); assertTrue(classifier.match(null).isEmpty());
        assertEquals(10, classifier.rules().size());
    }
    @Test void csvQuotingAndFormulaDefenseKeepOriginalText() {
        for (String s : List.of("=1+1", "+SUM(A1)", "-2", "@x", "  =x", "\t文字", "\n文字", "\u00a0=x", "\ufeff=x"))
            assertEquals("\"'" + s + "\"", InspectionProblemStatisticsService.csvCell(s));
        assertEquals("\"甲,\"\"乙\"\"\n丙\"", InspectionProblemStatisticsService.csvCell("甲,\"乙\"\n丙"));
        assertEquals("\"\"", InspectionProblemStatisticsService.csvCell(null));
    }
    @Test void weekAndMonthBucketsCrossYearAndLeapDay() {
        assertEquals(LocalDate.of(2020, 12, 28), InspectionProblemStatisticsService.bucket(LocalDate.of(2021, 1, 1), "week"));
        assertEquals(LocalDate.of(2024, 2, 1), InspectionProblemStatisticsService.bucket(LocalDate.of(2024, 2, 29), "month"));
        assertEquals(LocalDate.of(2024, 2, 29), InspectionProblemStatisticsService.bucket(LocalDate.of(2024, 2, 29), "day"));
    }
    @Test void filterDateLimitsAndConflictingSelectors() {
        Filter f = new Filter().validated(); assertEquals(29, java.time.temporal.ChronoUnit.DAYS.between(f.getFrom(), f.getTo()));
        f.setFrom(LocalDate.of(2024, 1, 1)); f.setTo(LocalDate.of(2024, 12, 31)); assertDoesNotThrow(f::validated);
        f.setTo(LocalDate.of(2025, 1, 1)); assertThrows(BusinessException.class, f::validated);
        Filter one = new Filter(); one.setTo(LocalDate.now()); assertThrows(BusinessException.class, one::validated);
        Filter space = new Filter(); space.setSpaceId(1L); assertThrows(BusinessException.class, space::validated);
        space.setProjectId(1L); space.setLocationMode("unlinked"); assertThrows(BusinessException.class, space::validated);
        Filter finder = new Filter(); finder.setFoundById(1L); finder.setUnknownFinder(true); assertThrows(BusinessException.class, finder::validated);
    }
    static class Engine {
        final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        final InspectionProblemStatisticsRepository repo = mock(InspectionProblemStatisticsRepository.class);
        final InspectionChecklist parser = mock(InspectionChecklist.class);
        final PagePermissionService permissions = mock(PagePermissionService.class);
        final ProjectAccessService access = mock(ProjectAccessService.class);
        final InspectionProblemStatisticsService service = new InspectionProblemStatisticsService(repo, parser, new InspectionProblemKeywordClassifier(), permissions, access, mock(ProjectSpaceService.class), mapper);
        Engine() {
            User user = new User(); user.setId(7L); when(access.currentUser()).thenReturn(user); when(access.projectIds(false, ProjectAccessService.SUPERVISION)).thenReturn(List.of(1L));
            when(repo.projects(anyCollection())).thenReturn(List.of(new Option(1L, "测试工程")));
        }
        ObjectNode root(int problems, String description) {
            ObjectNode root = mapper.createObjectNode(); root.put("version", 2);
            ObjectNode item = root.putArray("items").addObject().put("id", "i").put("content", "内容"); item.putArray("spaceIds"); item.putArray("photos");
            var ps = item.putArray("problems"); for (int i = 0; i < problems; i++) ps.addObject().put("id", "p" + i).put("description", description).putArray("attachments");
            return root;
        }
        void repeatBatch(String raw, ObjectNode data) {
            when(parser.parse(anyString())).thenReturn(data);
            var batch = IntStream.range(0, 100).mapToObj(i -> new RecordRow((long)i + 1, "测试编号", 1L, LocalDate.now(), 7L, "recorded", raw)).toList();
            when(repo.batch(any(), any(), any(), any())).thenReturn(batch);
        }
    }
    @Test void candidateLimitRejectsBeforeParsing() {
        Engine e = new Engine(); when(e.repo.count(any(), any())).thenReturn(10001L);
        BusinessException error = assertThrows(BusinessException.class, () -> e.service.overview(new Filter())); assertEquals(422, error.getCode()); verifyNoInteractions(e.parser);
    }
    @Test void accumulatedJsonLimitRejectsWithoutPartialOverview() {
        Engine e = new Engine(); e.repeatBatch(" ".repeat(60000), e.root(0, ""));
        assertEquals(422, assertThrows(BusinessException.class, () -> e.service.overview(new Filter())).getCode());
        verify(e.repo, atLeast(10)).batch(any(), any(), any(), any());
    }
    @Test void parsedProblemLimitAppliesBeforeKeywordFilters() {
        Engine e = new Engine(); e.repeatBatch("{}", e.root(200, "裂缝")); Filter f = new Filter(); f.setKeyword("不会匹配");
        assertEquals(422, assertThrows(BusinessException.class, () -> e.service.overview(f)).getCode());
    }
    @Test void exportByteLimitCheckedBeforeReturningDownload() {
        Engine e = new Engine(); e.repeatBatch("{}", e.root(20, "中".repeat(1000)));
        BusinessException error = assertThrows(BusinessException.class, () -> e.service.export(new Filter(), "details"));
        assertEquals(422, error.getCode()); assertTrue(error.getMessage().contains("16MiB"));
    }
    @Test void allEntrypointsRequirePagePermissionEvenWithoutProjects() {
        Engine e = new Engine(); doThrow(new BusinessException(403, "未授权")).when(e.permissions).require(anyString());
        assertThrows(BusinessException.class, () -> e.service.overview(new Filter())); assertThrows(BusinessException.class, () -> e.service.problems(new Filter()));
        assertThrows(BusinessException.class, () -> e.service.options(new Filter())); assertThrows(BusinessException.class, () -> e.service.export(new Filter(), "details"));
        verifyNoInteractions(e.repo);
    }
}
