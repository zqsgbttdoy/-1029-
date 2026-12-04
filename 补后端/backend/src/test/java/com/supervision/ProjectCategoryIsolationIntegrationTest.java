package com.supervision;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.supervision.util.JwtUtil;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

@SpringBootTest(properties = {"spring.datasource.url=jdbc:h2:mem:projectcategoryisolation;MODE=MySQL;DB_CLOSE_DELAY=-1", "app.upload.dir=target/project-category-test-uploads"})
@ActiveProfiles("e2e")
@AutoConfigureMockMvc(print = org.springframework.boot.test.autoconfigure.web.servlet.MockMvcPrint.NONE)
class ProjectCategoryIsolationIntegrationTest {

    private static final long INSURANCE = 970001L;
    private static final long SUPERVISION = 970002L;
    private static final long LEGACY = 970003L;
    private static final String PREFIX = "CAT-ISO-";
    private static final List<RecordTable> TABLES = List.of(
            new RecordTable("biz_daily_inspection", "inspection_date", "recorded", false),
            new RecordTable("biz_sideline_inspection", "inspection_date", "recorded", false),
            new RecordTable("biz_supervision_diary", "diary_date", "draft", false),
            new RecordTable("biz_supervision_log", "log_date", "draft", false),
            new RecordTable("biz_safety_log", "log_date", "draft", false),
            new RecordTable("biz_supervision_notice", "notice_date", "draft", true),
            new RecordTable("biz_work_contact", "contact_date", "draft", true),
            new RecordTable("biz_meeting_minutes", "meeting_date", "draft", true),
            new RecordTable("biz_supervision_monthly_report", "report_month", "draft", false));

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate db;
    @Autowired JwtUtil jwt;

    private record RecordTable(String table, String dateColumn, String status, boolean hasTitle) {}

    @BeforeEach
    void setup() {
        TABLES.forEach(table -> db.update("delete from " + table.table + " where code like '" + PREFIX + "%'"));
        db.update("delete from biz_project where id in (?,?,?)", INSURANCE, SUPERVISION, LEGACY);
        project(INSURANCE, "安责险项目", "安责险");
        project(SUPERVISION, "监理项目", "监理");
        project(LEGACY, "旧项目", null);
    }

    private void project(long id, String name, String category) {
        db.update("insert into biz_project(id,name,code,status,category) values (?,?,?,'active',?)",
                id, name, PREFIX + id, category);
    }

    private String token() {
        return "Bearer " + jwt.generateToken(1L, "admin", List.of());
    }

    private JsonNode call(MockHttpServletRequestBuilder request, int expected) throws Exception {
        var response = mvc.perform(request.header("Authorization", token())).andReturn().getResponse();
        assertEquals(expected, response.getStatus(), response.getContentAsString(java.nio.charset.StandardCharsets.UTF_8));
        return json.readTree(response.getContentAsByteArray()).path("data");
    }

    private JsonNode postJson(String path, Map<String, Object> body, int expected) throws Exception {
        return call(post(path).contentType("application/json").content(json.writeValueAsString(body)), expected);
    }

    private void seed(RecordTable table, long projectId, String suffix) {
        Object dateValue = "report_month".equals(table.dateColumn)
                ? "2026-12"
                : java.sql.Date.valueOf(java.time.LocalDate.now());
        String titleColumn = table.hasTitle ? ",title" : "";
        String titleValue = table.hasTitle ? ",'类别隔离测试'" : "";
        String authorColumn = table.table.equals("biz_daily_inspection") || table.table.equals("biz_sideline_inspection")
                ? "inspector_id" : "author_id";
        db.update("insert into " + table.table + " (code,project_id," + table.dateColumn
                        + ",status," + authorColumn + titleColumn + ") values (?,?,? ,? ,1" + titleValue + ")",
                PREFIX + table.table + "-" + suffix, projectId, dateValue, table.status);
    }

    @Test
    void supervisionListsAndDetailsExcludeInsuranceProjects() throws Exception {
        for (RecordTable table : TABLES) {
            seed(table, INSURANCE, "insurance");
            seed(table, SUPERVISION, "supervision");
            seed(table, LEGACY, "legacy");
        }

        for (String path : List.of("/daily-inspections", "/sideline-inspections", "/supervision-diaries",
                "/supervision-logs", "/safety-logs", "/supervision-notices", "/work-contacts",
                "/meeting-minutes", "/supervision-monthly-reports")) {
            JsonNode all = call(get(path), 200);
            assertTrue(all.path("total").asLong() >= 2, path + "应包含监理及旧项目记录");
            for (JsonNode record : all.path("list")) {
                assertNotEquals(INSURANCE, record.path("projectId").asLong(), path + "不得展示安责险记录");
            }
            JsonNode insurance = call(get(path).param("projectId", String.valueOf(INSURANCE)), 400);
            assertTrue(insurance.isNull() || insurance.isMissingNode(), path + "跨类别查询应拒绝且不返回数据");
        }

        for (RecordTable table : TABLES) {
            long id = db.queryForObject("select id from " + table.table + " where code=?",
                    Long.class, PREFIX + table.table + "-insurance");
            String path = switch (table.table) {
                case "biz_daily_inspection" -> "/daily-inspections/";
                case "biz_sideline_inspection" -> "/sideline-inspections/";
                case "biz_supervision_diary" -> "/supervision-diaries/";
                case "biz_supervision_log" -> "/supervision-logs/";
                case "biz_safety_log" -> "/safety-logs/";
                case "biz_supervision_notice" -> "/supervision-notices/";
                case "biz_work_contact" -> "/work-contacts/";
                case "biz_meeting_minutes" -> "/meeting-minutes/";
                default -> "/supervision-monthly-reports/";
            };
            call(get(path + id), 400);
        }
    }

    @Test
    void safetyInspectionKeepsUnassignedLegacyRecords() throws Exception {
        db.update("delete from biz_safety_inspection where title=?", PREFIX + "legacy-inspection");
        db.update("insert into biz_safety_inspection(title,project_id,category_code,category_name,inspection_time,inspector,"
                        + "answers_json,total_count,hazard_count,major_count,na_count,creator_id,creator_name) "
                        + "values (?,null,'building','房屋建筑',CURRENT_TIMESTAMP,'admin','[]',0,0,0,0,1,'admin')",
                PREFIX + "legacy-inspection");
        JsonNode page = call(get("/safety-inspections").param("keyword", PREFIX + "legacy-inspection"), 200);
        assertEquals(1, page.path("total").asLong());
        assertFalse(page.path("list").get(0).has("projectId"));
        long id = page.path("list").get(0).path("id").asLong();
        call(get("/safety-inspections/" + id), 200);
    }

    @Test
    void supervisionCreatesRejectInsuranceAndAcceptLegacyProjects() throws Exception {
        postJson("/safety-logs", Map.of("code", PREFIX + "safety", "projectId", INSURANCE,
                "logDate", "2026-12-01"), 400);
        postJson("/safety-logs", Map.of("code", PREFIX + "safety", "projectId", LEGACY,
                "logDate", "2026-12-01"), 200);

        postJson("/supervision-notices", Map.of("code", PREFIX + "notice", "projectId", INSURANCE,
                "noticeDate", "2026-12-01", "title", "隔离测试"), 400);
        postJson("/supervision-notices", Map.of("code", PREFIX + "notice", "projectId", LEGACY,
                "noticeDate", "2026-12-01", "title", "隔离测试"), 200);

        postJson("/work-contacts", Map.of("code", PREFIX + "contact", "projectId", INSURANCE,
                "contactDate", "2026-12-01", "title", "隔离测试"), 400);
        postJson("/work-contacts", Map.of("code", PREFIX + "contact", "projectId", LEGACY,
                "contactDate", "2026-12-01", "title", "隔离测试"), 200);

        postJson("/meeting-minutes", Map.of("code", PREFIX + "meeting", "projectId", INSURANCE,
                "meetingDate", "2026-12-01", "title", "隔离测试"), 400);
        postJson("/meeting-minutes", Map.of("code", PREFIX + "meeting", "projectId", LEGACY,
                "meetingDate", "2026-12-01", "title", "隔离测试"), 200);

        postJson("/supervision-monthly-reports", Map.of("code", PREFIX + "monthly", "projectId", INSURANCE,
                "reportMonth", "2026-12"), 400);
        postJson("/supervision-monthly-reports", Map.of("code", PREFIX + "monthly", "projectId", LEGACY,
                "reportMonth", "2026-12"), 200);
    }
}
