package com.supervision;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.supervision.common.AuthContext;
import com.supervision.util.JwtUtil;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.util.*;
import java.util.concurrent.atomic.AtomicLong;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.http.MediaType.APPLICATION_JSON;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 第三方最小权限契约回归（D01 / D04-N / D04-W）与评审 Major-1/2/3 残留通道回归：真实 H2 + MVC + 鉴权。
 * 负例：仅统计权限的受管账号写监理日志、未获授权的外部成员代答通知单/联系单均须 403 且不落库、不改状态；
 * 撤权后 update/submit/delete 既有草稿、软删角色后写入、仅统计权限成员建单均须 403；
 * 正例：管理员、持有对应页面权限的受管成员、未绑定角色的旧账号与无角色审核人正常路径不受影响。
 * 使用独立内存库 minprivtests，不访问既有实例或存量数据库。
 */
@SpringBootTest(properties = {
        "spring.datasource.url=jdbc:h2:mem:minprivtests;MODE=MySQL;DB_CLOSE_DELAY=-1",
        "app.upload.dir=target/min-priv-test-uploads"})
@ActiveProfiles("e2e")
@AutoConfigureMockMvc(print = org.springframework.boot.test.autoconfigure.web.servlet.MockMvcPrint.NONE)
@DisplayName("最小权限安全缺陷回归（D01/D04-N/D04-W + Major-1/2/3）")
class MinimumPrivilegeRegressionTest {

    private static final long ADMIN = 1L;
    private static final AtomicLong SEQ = new AtomicLong(500000);

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate db;
    @Autowired JwtUtil jwt;

    long project, statOnly, logWriter, noticeMember, contactMember, legacy;

    @BeforeEach
    void prepare() {
        project = SEQ.incrementAndGet();
        db.update("insert into biz_project(id,name,code,status,manager_id) values (?,?,?,'active',?)",
                project, "最小权限回归项目", "MP" + project, ADMIN);
        statOnly = member("仅统计");
        logWriter = member("日志填写");
        noticeMember = member("通知单协作");
        contactMember = member("联系单协作");
        legacy = member("未绑定角色旧账号");
        grant(statOnly, "page:inspection-problem-statistics");
        grant(logWriter, "page:supervision-log");
        grant(noticeMember, "page:supervision-notice");
        grant(contactMember, "page:work-contact");
        // legacy 不绑定任何角色：沿用历史项目成员规则
    }

    @AfterEach
    void clearIdentity() { AuthContext.clear(); }

    long member(String label) {
        long id = SEQ.incrementAndGet();
        db.update("insert into sys_user(id,name,status,project_id) values (?,?,'active',?)", id, label + id, project);
        return id;
    }

    long grant(long userId, String permissionCode) {
        long roleId = SEQ.incrementAndGet();
        db.update("insert into sys_role(id,name,code,status) values (?,?,?,'active')", roleId, "回归角色" + roleId, "mp_role_" + roleId);
        db.update("insert into sys_user_role(id,user_id,role_id) values (?,?,?)", SEQ.incrementAndGet(), userId, roleId);
        db.update("insert into sys_role_permission(id,role_id,permission_id) select ?,?,p.id from sys_permission p where p.code=?",
                SEQ.incrementAndGet(), roleId, permissionCode);
        return roleId;
    }

    String token(long uid) { return "Bearer " + jwt.generateToken(uid, "测试", List.of()); }

    JsonNode call(long uid, MockHttpServletRequestBuilder request, int httpStatus) throws Exception {
        MvcResult result = mvc.perform(request.header("Authorization", token(uid)))
                .andExpect(status().is(httpStatus)).andReturn();
        return json.readTree(result.getResponse().getContentAsByteArray());
    }

    MockHttpServletRequestBuilder body(MockHttpServletRequestBuilder request, Object value) throws Exception {
        return request.contentType(APPLICATION_JSON).content(json.writeValueAsString(value));
    }

    Map<String, Object> logInput() {
        return new LinkedHashMap<>(Map.of("projectId", project, "logDate", "2026-11-24", "content", "最小权限回归正文"));
    }

    MockHttpServletRequestBuilder createLog() throws Exception {
        return body(post("/supervision-logs").header("Idempotency-Key", UUID.randomUUID().toString()), logInput());
    }

    long createNotice() throws Exception {
        return call(ADMIN, body(post("/supervision-notices"), noticeInput()), 200).path("data").path("id").asLong();
    }

    Map<String, Object> noticeInput() {
        return new LinkedHashMap<>(Map.of("projectId", project, "code", "MP-N-" + UUID.randomUUID(),
                "noticeDate", "2026-11-24", "title", "整改通知", "content", "请整改裂缝", "status", "issued", "photos", "[]", "attachments", "[]"));
    }

    long createContact() throws Exception {
        return call(ADMIN, body(post("/work-contacts"), contactInput()), 200).path("data").path("id").asLong();
    }

    Map<String, Object> contactInput() {
        return new LinkedHashMap<>(Map.of("projectId", project, "code", "MP-W-" + UUID.randomUUID(),
                "contactDate", "2026-11-24", "title", "协调联系单", "content", "请安排人员到位", "status", "sent", "photos", "[]", "attachments", "[]"));
    }

    MockHttpServletRequestBuilder withVersion(MockHttpServletRequestBuilder request, JsonNode record) {
        return request.header("X-Record-Version", String.valueOf(record.path("lockVersion").asLong()));
    }

    MockHttpServletRequestBuilder reply(String kind, long id) throws Exception {
        return body(post("/" + kind + "/" + id + "/reply"), Map.of("replyContent", "回归回复内容"));
    }

    // ---------------- D01：监理日志写入口 ----------------

    @Test
    @DisplayName("D01：仅持巡检统计权限的受管账号写监理日志须 403 且不落库")
    void statOnlyMemberCannotCreateSupervisionLog() throws Exception {
        JsonNode denied = call(statOnly, createLog(), 403);
        assertEquals(403, denied.path("code").asInt());
        assertTrue(denied.path("message").asText().contains("监理日志"));
        assertEquals(0L, db.queryForObject("select count(*) from biz_supervision_log where project_id=?", Long.class, project));
    }

    @Test
    @DisplayName("D01 正例：持有监理日志页面权限的受管成员仍可创建")
    void permittedMemberCanCreateSupervisionLog() throws Exception {
        JsonNode created = call(logWriter, createLog(), 200).path("data");
        assertEquals(logWriter, created.path("authorId").asLong());
        assertEquals("draft", created.path("status").asText());
    }

    @Test
    @DisplayName("D01 正例：管理员创建监理日志不受影响")
    void adminCanCreateSupervisionLog() throws Exception {
        JsonNode created = call(ADMIN, createLog(), 200).path("data");
        assertEquals(ADMIN, created.path("authorId").asLong());
    }

    @Test
    @DisplayName("D01 正例：未绑定角色的旧项目成员沿用历史规则仍可创建")
    void legacyMemberWithoutRoleKeepsHistoricalWriteAccess() throws Exception {
        call(legacy, createLog(), 200);
    }

    // ---------------- D04-N：通知单回复 ----------------

    @Test
    @DisplayName("D04-N：未获通知单授权的外部成员代答须 403 且状态不被改写")
    void unassignedMemberCannotReplyNotice() throws Exception {
        long notice = createNotice();
        JsonNode denied = call(statOnly, reply("supervision-notices", notice), 403);
        assertEquals(403, denied.path("code").asInt());
        assertTrue(denied.path("message").asText().contains("通知单"));
        JsonNode after = call(ADMIN, get("/supervision-notices/" + notice), 200).path("data");
        assertEquals("issued", after.path("status").asText());
        assertTrue(after.path("replyContent").isNull() || after.path("replyContent").isMissingNode());
    }

    @Test
    @DisplayName("D04-N 正例：持有通知单页面权限的受管成员仍可回复")
    void authorizedMemberCanReplyNotice() throws Exception {
        long notice = createNotice();
        JsonNode replied = call(noticeMember, reply("supervision-notices", notice), 200).path("data");
        assertEquals("responded", replied.path("status").asText());
        assertEquals("回归回复内容", replied.path("replyContent").asText());
    }

    @Test
    @DisplayName("D04-N 正例：未绑定角色的旧项目成员沿用历史规则仍可回复")
    void legacyMemberWithoutRoleKeepsHistoricalNoticeReply() throws Exception {
        long notice = createNotice();
        assertEquals("responded", call(legacy, reply("supervision-notices", notice), 200).path("data").path("status").asText());
    }

    // ---------------- D04-W：工作联系单回复 ----------------

    @Test
    @DisplayName("D04-W：未获联系单授权的外部成员代答须 403 且状态不被改写")
    void unassignedMemberCannotReplyWorkContact() throws Exception {
        long contact = createContact();
        JsonNode denied = call(statOnly, reply("work-contacts", contact), 403);
        assertEquals(403, denied.path("code").asInt());
        assertTrue(denied.path("message").asText().contains("联系单"));
        JsonNode after = call(ADMIN, get("/work-contacts/" + contact), 200).path("data");
        assertEquals("sent", after.path("status").asText());
        assertTrue(after.path("replyContent").isNull() || after.path("replyContent").isMissingNode());
    }

    @Test
    @DisplayName("D04-W 正例：持有联系单页面权限的受管成员仍可回复")
    void authorizedMemberCanReplyWorkContact() throws Exception {
        long contact = createContact();
        JsonNode replied = call(contactMember, reply("work-contacts", contact), 200).path("data");
        assertEquals("replied", replied.path("status").asText());
        assertEquals("回归回复内容", replied.path("replyContent").asText());
    }

    @Test
    @DisplayName("D04-W 正例：未绑定角色的旧项目成员沿用历史规则仍可回复")
    void legacyMemberWithoutRoleKeepsHistoricalContactReply() throws Exception {
        long contact = createContact();
        assertEquals("replied", call(legacy, reply("work-contacts", contact), 200).path("data").path("status").asText());
    }

    // ---------------- Major-1：撤权后既有 LOG 草稿的残留写通道 ----------------

    /** 旧账号时期写有草稿→事后被绑“仅统计”角色成为受管账号。 */
    JsonNode legacyLogDraftThenRevoked() throws Exception {
        JsonNode created = call(legacy, createLog(), 200).path("data");
        grant(legacy, "page:inspection-problem-statistics");
        return created;
    }

    @Test
    @DisplayName("Major-1：撤权后修改既有 LOG 草稿须 403 且内容不被覆盖")
    void revokedMemberCannotUpdateOwnLogDraft() throws Exception {
        JsonNode draft = legacyLogDraftThenRevoked();
        JsonNode denied = call(legacy, withVersion(body(put("/supervision-logs/" + draft.path("id").asLong()),
                Map.of("content", "越权覆盖")), draft), 403);
        assertEquals(403, denied.path("code").asInt());
        // 草稿仅作者可见（管理员也不能读他人草稿），直接核库确认内容未被覆盖
        assertEquals("最小权限回归正文", db.queryForObject("select content from biz_supervision_log where id=?", String.class, draft.path("id").asLong()));
        assertEquals("draft", db.queryForObject("select status from biz_supervision_log where id=?", String.class, draft.path("id").asLong()));
    }

    @Test
    @DisplayName("Major-1：撤权后提交既有 LOG 草稿须 403 且状态不变")
    void revokedMemberCannotSubmitOwnLogDraft() throws Exception {
        JsonNode draft = legacyLogDraftThenRevoked();
        call(legacy, withVersion(post("/supervision-logs/" + draft.path("id").asLong() + "/submit"), draft), 403);
        assertEquals("draft", db.queryForObject("select status from biz_supervision_log where id=?", String.class, draft.path("id").asLong()));
    }

    @Test
    @DisplayName("Major-1：撤权后删除既有 LOG 草稿须 403 且记录仍在")
    void revokedMemberCannotDeleteOwnLogDraft() throws Exception {
        JsonNode draft = legacyLogDraftThenRevoked();
        call(legacy, withVersion(delete("/supervision-logs/" + draft.path("id").asLong()), draft), 403);
        assertEquals("draft", db.queryForObject("select status from biz_supervision_log where id=?", String.class, draft.path("id").asLong()));
    }

    @Test
    @DisplayName("Major-1 正例：授权受管成员仍可修改本人 LOG 草稿")
    void permittedMemberCanUpdateOwnLog() throws Exception {
        JsonNode created = call(logWriter, createLog(), 200).path("data");
        JsonNode updated = call(logWriter, withVersion(body(put("/supervision-logs/" + created.path("id").asLong()),
                Map.of("content", "授权成员修改")), created), 200).path("data");
        assertEquals("授权成员修改", updated.path("content").asText());
        assertEquals("draft", updated.path("status").asText());
    }

    // ---------------- Major-2：通知单/联系单 reply 之外的写入口 ----------------

    @Test
    @DisplayName("Major-2：仅统计权限受管成员创建通知单须 403 且不落库")
    void statOnlyMemberCannotCreateNotice() throws Exception {
        JsonNode denied = call(statOnly, body(post("/supervision-notices"), noticeInput()), 403);
        assertEquals(403, denied.path("code").asInt());
        assertTrue(denied.path("message").asText().contains("通知单"));
        assertEquals(0L, db.queryForObject("select count(*) from biz_supervision_notice where project_id=?", Long.class, project));
    }

    @Test
    @DisplayName("Major-2：仅统计权限受管成员创建联系单须 403 且不落库")
    void statOnlyMemberCannotCreateWorkContact() throws Exception {
        JsonNode denied = call(statOnly, body(post("/work-contacts"), contactInput()), 403);
        assertEquals(403, denied.path("code").asInt());
        assertTrue(denied.path("message").asText().contains("联系单"));
        assertEquals(0L, db.queryForObject("select count(*) from biz_work_contact where project_id=?", Long.class, project));
    }

    @Test
    @DisplayName("Major-2：撤权后修改/删除既有通知单与联系单均须 403 且单据不变")
    void revokedMemberCannotUpdateOrDeleteExistingDocuments() throws Exception {
        Map<String, Object> noticeBody = noticeInput(), contactBody = contactInput();
        long notice = call(legacy, body(post("/supervision-notices"), noticeBody), 200).path("data").path("id").asLong();
        long contact = call(legacy, body(post("/work-contacts"), contactBody), 200).path("data").path("id").asLong();
        grant(legacy, "page:inspection-problem-statistics");
        call(legacy, body(put("/supervision-notices/" + notice), noticeBody), 403);
        call(legacy, delete("/supervision-notices/" + notice), 403);
        call(legacy, body(put("/work-contacts/" + contact), contactBody), 403);
        call(legacy, delete("/work-contacts/" + contact), 403);
        assertEquals("issued", call(ADMIN, get("/supervision-notices/" + notice), 200).path("data").path("status").asText());
        assertEquals("sent", call(ADMIN, get("/work-contacts/" + contact), 200).path("data").path("status").asText());
    }

    @Test
    @DisplayName("Major-2 正例：无角色审核人 responded→verified 流转不受影响")
    void legacyReviewerCanVerifyRespondedNotice() throws Exception {
        long reviewer = member("无角色审核人");
        db.update("insert into biz_project_member(id,project_id,user_id,enabled,can_review) values (?,?,?,1,1)",
                SEQ.incrementAndGet(), project, reviewer);
        Map<String, Object> input = noticeInput();
        long notice = call(ADMIN, body(post("/supervision-notices"), input), 200).path("data").path("id").asLong();
        assertEquals("responded", call(legacy, reply("supervision-notices", notice), 200).path("data").path("status").asText());
        input.put("status", "verified");
        assertEquals("verified", call(reviewer, body(put("/supervision-notices/" + notice), input), 200).path("data").path("status").asText());
    }

    // ---------------- Major-3：删除角色（软删）即时收权 ----------------

    @Test
    @DisplayName("Major-3：软删角色后绑定仍在但权限清空，新建与修改既有草稿均须 403")
    void deletedRoleRevokesLogWriteImmediately() throws Exception {
        long writer = member("将被删角色成员");
        long roleId = grant(writer, "page:supervision-log");
        JsonNode created = call(writer, createLog(), 200).path("data");
        db.update("update sys_role set status='inactive' where id=?", roleId);
        // 绑定计数保持统计全部绑定：账号仍属受管，不会因删角色回落旧账号规则
        assertEquals(1L, db.queryForObject("select count(*) from sys_user_role where user_id=?", Long.class, writer));
        JsonNode denied = call(writer, createLog(), 403);
        assertEquals(403, denied.path("code").asInt());
        call(writer, withVersion(body(put("/supervision-logs/" + created.path("id").asLong()), Map.of("content", "删角色后覆盖")), created), 403);
    }
}