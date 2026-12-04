package com.supervision;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import com.supervision.util.JwtUtil;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.atomic.AtomicLong;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

/** 不经过生产数据，验证问题全集、权限、空间归集与导出同源。 */
@SpringBootTest(properties = {"spring.datasource.url=jdbc:h2:mem:problemstatistics;MODE=MySQL;DB_CLOSE_DELAY=-1", "app.upload.dir=target/statistics-test-uploads"})
@ActiveProfiles("e2e")
@AutoConfigureMockMvc(print = org.springframework.boot.test.autoconfigure.web.servlet.MockMvcPrint.NONE)
class InspectionProblemStatisticsIntegrationTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate db;
    @Autowired JwtUtil jwt;
    static final AtomicLong seq = new AtomicLong(910000);
    static final String BASE = "/statistics/inspection-problems/";
    long user, peer, outsider, project, other, role;
    @BeforeEach void setup() {
        user = seq.incrementAndGet(); peer = seq.incrementAndGet(); outsider = seq.incrementAndGet();
        project = seq.incrementAndGet(); other = seq.incrementAndGet(); role = seq.incrementAndGet();
        for (long id : List.of(user, peer, outsider)) db.update("insert into sys_user(id,name,status) values (?,?,'active')", id, "同名人员");
        db.update("insert into biz_project(id,name,code,status,manager_id) values (?,?,?,'active',?)", project, "统计项目", "STAT" + project, user);
        db.update("insert into biz_project(id,name,code,status,manager_id) values (?,?,?,'active',?)", other, "不可见项目", "STAT" + other, outsider);
        db.update("update sys_user set project_id=? where id=?", project, peer);
        db.update("insert into sys_role(id,name,code,status) values (?,'统计角色',?,'active')", role, "stat" + role);
        db.update("insert into sys_role_permission(role_id,permission_id) select ?,id from sys_permission where code='page:inspection-problem-statistics'", role);
        for (long id : List.of(user, peer, outsider)) db.update("insert into sys_user_role(user_id,role_id) values (?,?)", id, role);
    }
    String token(long uid) { return "Bearer " + jwt.generateToken(uid, "统计用户", List.of()); }
    MockHttpServletRequestBuilder req(String path) { return get(BASE + path).param("projectId", "" + project).param("from", "2026-11-01").param("to", "2026-11-30"); }
    JsonNode call(long uid, MockHttpServletRequestBuilder req, int status) throws Exception {
        var response = mvc.perform(req.header("Authorization", token(uid))).andReturn().getResponse();
        assertEquals(status, response.getStatus(), response.getContentAsString(StandardCharsets.UTF_8));
        return json.readTree(response.getContentAsByteArray()).path("data");
    }
    ObjectNode checklist(int problems, Long finder, Long... locations) {
        ObjectNode root = json.createObjectNode().put("version", 2); ArrayNode items = root.putArray("items");
        for (int i = 0; i < Math.max(1, (problems + 19) / 20); i++) {
            ObjectNode item = items.addObject().put("id", "item-" + i).put("content", "检查墙面").put("result", "noncompliant");
            item.putArray("photos"); ArrayNode ids = item.putArray("spaceIds"), snapshots = item.putArray("spaceSnapshots");
            for (long id : locations) { ids.add(id); snapshots.addObject().put("spaceId", id).put("path", "保存时的旧路径"); }
            ArrayNode ps = item.putArray("problems");
            for (int n = i * 20; n < Math.min(problems, (i + 1) * 20); n++) {
                ObjectNode p = ps.addObject().put("id", "problem-" + n).put("description", "裂缝、裂缝与渗漏");
                p.putArray("attachments"); if (finder != null) p.put("foundById", finder).put("foundByName", "历史名字");
            }
        }
        return root;
    }
    long record(long pid, long author, String status, String raw, String date) {
        long id = seq.incrementAndGet();
        db.update("insert into biz_daily_inspection(id,code,project_id,inspection_date,inspector_id,status,checklist,lock_version) values (?,?,?,?,?,?,?,0)",
                id, "STAT-" + id, pid, date, author, status, raw); return id;
    }
    long record(ObjectNode data) { return record(project, user, "recorded", data.toString(), "2026-11-19"); }
    long space(Long parent, String type, String name) {
        long id = seq.incrementAndGet(); String prefix = parent == null ? "/" : db.queryForObject("select id_path from biz_project_space where id=?", String.class, parent);
        db.update("insert into biz_project_space(id,project_id,parent_id,node_type,scope_key,code,normalized_code,name,id_path,status,ever_referenced,lock_version,sort_order) values (?,?,?,?,?,?,?,?,?,'active',false,0,0)",
                id, project, parent, type, "scope" + id, "S" + id, "S" + id, name, prefix + id + "/"); return id;
    }
    long count(JsonNode overview) { return overview.path("summary").path("problemCount").asLong(); }
    @Test void historicalAttachmentsExposeOnlySafeReferencesWithoutRewritingSource() throws Exception {
        ObjectNode root = checklist(1, user), item = (ObjectNode) root.path("items").get(0);
        ArrayNode files = (ArrayNode) item.path("problems").get(0).path("attachments");
        files.addObject().put("url", "uploads/20261120/demo.txt").put("name", "C:\\private\\demo.txt").put("diskPath", "hidden-server-path");
        files.addObject().put("url", "C:\\private\\bad.txt").put("name", "bad.txt");
        ((ArrayNode) item.path("photos")).addObject().put("url", "/api/files/content?signature=old-secret").put("name", "old.png");
        long id = record(root);
        JsonNode response = call(user, req("problems"), 200), row = response.path("list").get(0);
        assertEquals(2, row.path("attachmentCount").asInt());
        assertEquals("/api/uploads/20261120/demo.txt", row.path("attachments").get(0).path("url").asText());
        assertEquals("demo.txt", row.path("attachments").get(0).path("name").asText());
        assertTrue(row.path("attachments").get(1).path("unavailable").asBoolean());
        assertFalse(response.toString().contains("private")); assertFalse(response.toString().contains("hidden-server-path"));
        assertFalse(response.toString().contains("old-secret"));
        assertEquals(2, call(user, req("overview"), 200).path("meta").path("warnings").path("invalidAttachment").asInt());
        assertEquals(root.toString(), db.queryForObject("select checklist from biz_daily_inspection where id=?", String.class, id));
    }
    @Test void totalsIncludeUnlocatedAndEmptyProblemsAndDoNotInferRectification() throws Exception {
        record(checklist(2, user)); ObjectNode empty = checklist(1, null); ((ObjectNode)empty.path("items").get(0).path("problems").get(0)).put("description", ""); record(empty);
        record(checklist(0, user)); record(project, user, "recorded", null, "2026-11-19");
        JsonNode v = call(user, req("overview"), 200); assertEquals(3, count(v));
        assertEquals(2, v.path("summary").path("inspectionsWithProblems").asInt());
        assertEquals(3, v.path("summary").path("unlinkedProblemCount").asInt());
        assertEquals(1, v.path("summary").path("unknownFinderProblemCount").asInt());
        assertFalse(v.path("rectification").path("available").asBoolean()); assertTrue(v.path("rectification").path("rectifiedCount").isNull());
        assertEquals(1, v.path("keywords").path("emptyTextCount").asInt());
        for (JsonNode k : v.path("keywords").path("rows")) assertEquals(2, k.path("problemCount").asInt());
        JsonNode list = call(user, req("problems"), 200); assertEquals(3, list.path("total").asInt());
    }
    @Test void spaceDeduplicationSubtreesDisabledNodesAndIndexFallback() throws Exception {
        long b = space(null, "building", "1号楼"), f = space(b, "floor", "1层"), f2 = space(b, "floor", "2层");
        long r1 = space(f, "room", "101"), r2 = space(f, "room", "102"), r3 = space(f2, "room", "201");
        long id = record(checklist(1, user, r1, r2, r3)); db.update("update biz_project_space set status='disabled' where id=?", f);
        db.update("insert into biz_inspection_problem_location(project_id,inspection_id,check_item_id,problem_id,space_id,problem_text) values (?,?, 'old-item','old-problem',?,'旧索引')", project, id, r1);
        JsonNode v = call(user, req("overview").param("spaceLevel", "floor"), 200);
        assertEquals(1, count(v)); assertEquals(2, v.path("bySpace").path("rows").size());
        for (JsonNode g : v.path("bySpace").path("rows")) assertEquals(1, g.path("problemCount").asInt());
        assertEquals(3, v.path("meta").path("warnings").path("missingLocationIndex").asInt());
        assertEquals(1, v.path("meta").path("warnings").path("staleLocationIndex").asInt());
        assertEquals(1, count(call(user, req("overview").param("spaceId", "" + f), 200)));
        assertEquals(0, count(call(user, req("overview").param("spaceId", "" + f).param("spaceScope", "self"), 200)));
        JsonNode detail = call(user, req("problems").param("spaceId", "" + f), 200).path("list").get(0);
        assertEquals(3, detail.path("spaceSnapshots").size()); assertEquals("保存时的旧路径", detail.path("spaceSnapshots").get(0).path("path").asText());
        assertTrue(detail.path("sourceUrl").asText().contains("readonly=true&itemId=item-0&problemId=problem-0"));
        assertEquals(1, db.queryForObject("select count(*) from biz_inspection_problem_location where inspection_id=?", Integer.class, id));
    }
    @Test void coarseAndInvalidLocationsAreNotSpreadAcrossFloors() throws Exception {
        long b = space(null, "building", "整栋"); space(b, "floor", "一层"); record(checklist(1, user, b));
        record(checklist(1, user, 99999999L));
        JsonNode v = call(user, req("overview").param("spaceLevel", "floor"), 200); assertEquals(2, count(v));
        assertEquals(0, v.path("bySpace").path("rows").size()); assertEquals(1, v.path("spaceUnknown").path("unspecified").asInt());
        assertEquals(1, v.path("spaceUnknown").path("unresolved").asInt());
        assertEquals("历史位置不可解析", call(user, req("problems"), 200).path("list").get(0).path("spaceSnapshots").get(0).path("path").asText());
    }
    @Test void legacyLocationsAndExplicitEmptyOverrideAreReadOnly() throws Exception {
        long b = space(null, "building", "历史楼"); ObjectNode root = checklist(1, user); root.put("version", 1);
        ObjectNode item = (ObjectNode)root.path("items").get(0); item.remove(List.of("spaceIds", "spaceSnapshots"));
        ObjectNode p = (ObjectNode)item.path("problems").get(0); p.putArray("spaceIds").add(b); p.putArray("spaceSnapshots").addObject().put("spaceId", b).put("path", "旧问题位置");
        p.put("description", ""); p.put("name", "空鼓旧名称"); long id = record(root);
        assertEquals(1, count(call(user, req("overview").param("keywordKey", "hollow"), 200)));
        assertEquals(root.toString(), db.queryForObject("select checklist from biz_daily_inspection where id=?", String.class, id));
        item.putArray("spaceIds"); db.update("update biz_daily_inspection set checklist=? where id=?", root.toString(), id);
        assertEquals(1, call(user, req("overview"), 200).path("summary").path("unlinkedProblemCount").asInt());
    }
    @Test void statusesDraftsAndProblemFindersAreIndependentFromRecordAuthor() throws Exception {
        for (String s : List.of("recorded", "submitted", "pending", "approved", "rejected", "fixed", "active")) record(project, user, s, checklist(1, peer).toString(), "2026-11-19");
        record(project, user, "draft", checklist(1, user).toString(), "2026-11-19");
        record(project, peer, "draft", checklist(1, peer).toString(), "2026-11-19");
        record(project, user, "inactive", checklist(1, user).toString(), "2026-11-19");
        assertEquals(7, count(call(user, req("overview"), 200))); assertEquals(8, count(call(user, req("overview").param("includeOwnDrafts", "true"), 200)));
        assertEquals(7, count(call(user, req("overview").param("foundById", "" + peer), 200)));
        assertEquals(0, count(call(user, req("overview").param("foundById", "" + user), 200)));
    }
    @Test void permissionRevocationProjectIsolationAndAdminBootstrap() throws Exception {
        record(checklist(1, user)); call(outsider, req("overview"), 403); call(outsider, req("export"), 403);
        JsonNode codes = call(user, get("/auth/permissions"), 200); assertTrue(codes.toString().contains("page:inspection-problem-statistics"));
        String oldToken = token(user); db.update("delete from sys_role_permission where role_id=?", role);
        for (String endpoint : List.of("options", "overview", "problems", "export"))
            assertEquals(403, mvc.perform(req(endpoint).header("Authorization", oldToken)).andReturn().getResponse().getStatus());
        long admin = db.queryForObject("select id from sys_user where name='admin'", Long.class);
        assertEquals(1, count(call(admin, req("overview"), 200)));
        call(user, get("/permissions/tree"), 403);
    }
    @Test void paginationAndCsvUseAllProblemsNotOnlyFirstRecordPage() throws Exception {
        for (int i = 0; i < 6; i++) record(checklist(200, user));
        JsonNode v = call(user, req("overview"), 200); assertEquals(1200, count(v));
        JsonNode last = call(user, req("problems").param("pageNum", "12").param("pageSize", "100"), 200);
        assertEquals(1200, last.path("total").asInt()); assertEquals(100, last.path("list").size());
        var response = mvc.perform(req("export").param("scope", "details").header("Authorization", token(user))).andReturn().getResponse();
        assertEquals(200, response.getStatus()); byte[] bytes = response.getContentAsByteArray(); assertEquals((byte)0xEF, bytes[0]);
        String csv = new String(bytes, StandardCharsets.UTF_8); assertEquals(1200, csv.lines().filter(s -> s.startsWith("\"2026-11-19\"")).count());
        assertFalse(csv.contains("/api/uploads/"));
    }
    @Test void invalidFiltersBadJsonAndUnknownKeywordDoNotReturnMisleadingZeros() throws Exception {
        for (var request : List.of(req("overview").param("pageSize", "0"), req("overview").param("granularity", "bad"), req("overview").param("keywordKey", "bad"),
                get(BASE + "overview").param("projectId", "" + project).param("from", "2026-12-01").param("to", "2026-11-30"), req("overview").param("pageNum", "not-number"), req("overview").param("foundById", "-1"))) call(user, request, 400);
        record(project, user, "recorded", "{broken", "2026-11-19"); call(user, req("overview"), 409); call(user, req("export"), 409);
    }
    @Test void emptyRangeFillsBucketsAndOptionsAreScoped() throws Exception {
        JsonNode v = call(user, req("overview"), 200); assertEquals(30, v.path("trend").size()); assertEquals(0, count(v));
        record(checklist(1, peer)); record(other, outsider, "recorded", checklist(1, outsider).toString(), "2026-11-19");
        JsonNode opts = call(user, req("options"), 200); assertEquals(1, opts.path("finders").size()); assertEquals(peer, opts.path("finders").get(0).path("id").asLong());
    }
    @Test void topTenDoesNotTruncateSummaryExportAndSameNamesKeepDistinctIds() throws Exception {
        for (int i = 0; i < 12; i++) {
            long finder = seq.incrementAndGet(); db.update("insert into sys_user(id,name,status) values (?,'同名发现人','active')", finder);
            record(checklist(1, finder));
        }
        JsonNode v = call(user, req("overview"), 200);
        assertEquals(12, v.path("byFinder").path("totalGroups").asInt()); assertEquals(10, v.path("byFinder").path("rows").size());
        assertEquals(12, v.path("summary").path("knownFinderCount").asInt());
        var response = mvc.perform(req("export").param("scope", "summary").header("Authorization", token(user))).andReturn().getResponse();
        assertEquals(200, response.getStatus());
        assertEquals(12, response.getContentAsString(StandardCharsets.UTF_8).lines().filter(s -> s.startsWith("\"发现人\"")).count());
    }
    @Test void crossProjectSpaceDoesNotLeakSnapshotAndNoProjectPermissionReturnsEmpty() throws Exception {
        long b = space(null, "building", "不可见楼名称"); db.update("update biz_project_space set project_id=? where id=?", other, b);
        record(checklist(1, user, b));
        String detail = call(user, req("problems"), 200).toString();
        assertFalse(detail.contains("不可见楼名称")); assertFalse(detail.contains("保存时的旧路径")); assertTrue(detail.contains("历史位置不可解析"));
        call(user, req("overview").param("spaceId", "" + b), 403);
        long none = seq.incrementAndGet(); db.update("insert into sys_user(id,name,status) values (?,'无项目人员','active')", none);
        db.update("insert into sys_user_role(user_id,role_id) values (?,?)", none, role);
        assertEquals(0, count(call(none, get(BASE + "overview"), 200)));
    }
    @Test void emptyIssuesAndAttachmentContextDoNotChangeProblemTotals() throws Exception {
        ObjectNode data = checklist(1, peer); ObjectNode item = (ObjectNode)data.path("items").get(0);
        ((ArrayNode)item.path("photos")).addObject().put("name", "检查照片.png").put("url", "/api/uploads/check.png");
        ((ArrayNode)item.path("problems").get(0).path("attachments")).addObject().put("name", "问题附件.png").put("url", "/api/uploads/problem.png");
        record(data); long old = record(project, user, "recorded", null, "2026-11-19"); db.update("update biz_daily_inspection set issues='历史顶层问题文字' where id=?", old);
        JsonNode v = call(user, req("overview"), 200); assertEquals(1, count(v)); assertEquals(1, v.path("summary").path("attachmentCount").asInt());
        JsonNode row = call(user, req("problems"), 200).path("list").get(0); assertEquals(1, row.path("itemPhotos").size()); assertEquals(1, row.path("attachments").size());
    }
    @Test void calendarBoundsAndSearchShareTheSameEngine() throws Exception {
        record(project, user, "recorded", checklist(2, user).toString(), "2024-02-29");
        JsonNode v = call(user, get(BASE + "overview").param("projectId", "" + project).param("from", "2024-02-28").param("to", "2024-03-01").param("granularity", "month"), 200);
        assertEquals(2, v.path("trend").size()); assertEquals(2, v.path("trend").get(0).path("problemCount").asInt());
        assertEquals("2024-02-28", v.path("trend").get(0).path("from").asText()); assertEquals("2024-02-29", v.path("trend").get(0).path("to").asText());
        record(checklist(3, user));
        var request = req("overview").param("keyword", "裂缝").param("keywordKey", "leak").param("locationMode", "unlinked");
        assertEquals(3, count(call(user, request, 200)));
        assertEquals(0, count(call(user, req("overview").param("keyword", ".*"), 200)));
    }
    @Test void exportOverTenThousandRowsFailsBeforeDownload() throws Exception {
        for (int i = 0; i < 51; i++) record(checklist(200, user));
        call(user, req("export"), 422);
    }
}
