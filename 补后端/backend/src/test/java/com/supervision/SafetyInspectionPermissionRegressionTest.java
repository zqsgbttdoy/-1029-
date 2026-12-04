package com.supervision;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.supervision.common.AuthContext;
import com.supervision.util.JwtUtil;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.util.List;
import java.util.concurrent.atomic.AtomicLong;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

/**
 * 安责险巡检纳入角色权限体系回归：真实 H2 + MVC + 鉴权，口径与通知单/联系单受管账号守卫一致。
 * 负例：仅统计权限的受管账号访问模板/列表/详情/创建/签字/导出/删除全部端点均须 403 且不落库、不删记录；
 * 撤权（补绑仅统计角色）与软删角色后，既有记录的签字/删除通道即时关闭。
 * 正例：持有 page:safety-inspection 的受管成员全端点可用；admin 恒放行；未绑定角色的旧账号沿用历史项目成员规则。
 * 使用独立内存库 safetyinsperm，不访问既有实例或存量数据库。
 */
@SpringBootTest(properties = {
        "spring.datasource.url=jdbc:h2:mem:safetyinsperm;MODE=MySQL;DB_CLOSE_DELAY=-1",
        "app.upload.dir=target/safety-inspection-perm-uploads"})
@ActiveProfiles("e2e")
@AutoConfigureMockMvc(print = org.springframework.boot.test.autoconfigure.web.servlet.MockMvcPrint.NONE)
@DisplayName("安责险巡检页面权限回归（page:safety-inspection）")
class SafetyInspectionPermissionRegressionTest {

    private static final long ADMIN = 1L;
    private static final AtomicLong SEQ = new AtomicLong(600000);
    private static final String PNG_BASE64 =
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aS9sAAAAASUVORK5CYII=";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate db;
    @Autowired JwtUtil jwt;

    long project, permitted, statOnly, legacy;

    @BeforeEach
    void prepare() {
        project = SEQ.incrementAndGet();
        db.update("insert into biz_project(id,name,code,status,category,manager_id) values (?,?,?,'active','安责险',?)",
                project, "安责险权限回归项目", "SIP" + project, ADMIN);
        permitted = member("安责险受管有权");
        statOnly = member("安责险仅统计");
        legacy = member("安责险无角色旧账号");
        grant(permitted, "page:safety-inspection");
        grant(statOnly, "page:inspection-problem-statistics");
        // legacy 不绑定任何角色：沿用历史项目成员规则
    }

    @AfterEach
    void clearIdentity() { AuthContext.clear(); }

    long member(String label) {
        long id = SEQ.incrementAndGet();
        db.update("insert into sys_user(id,name,status) values (?,?,'active')", id, label + id);
        db.update("insert into biz_project_member(project_id,user_id,enabled,can_review) values (?,?,true,false)", project, id);
        return id;
    }

    long grant(long userId, String permissionCode) {
        long roleId = SEQ.incrementAndGet();
        db.update("insert into sys_role(id,name,code,status) values (?,?,?,'active')", roleId, "安责险回归角色" + roleId, "sip_role_" + roleId);
        db.update("insert into sys_user_role(id,user_id,role_id) values (?,?,?)", SEQ.incrementAndGet(), userId, roleId);
        db.update("insert into sys_role_permission(id,role_id,permission_id) select ?,?,p.id from sys_permission p where p.code=?",
                SEQ.incrementAndGet(), roleId, permissionCode);
        return roleId;
    }

    String token(long uid) { return "Bearer " + jwt.generateToken(uid, "安责险权限回归", List.of()); }

    JsonNode call(long uid, MockHttpServletRequestBuilder request, int httpStatus) throws Exception {
        var response = mvc.perform(request.header("Authorization", token(uid))).andReturn().getResponse();
        assertEquals(httpStatus, response.getStatus(), response.getContentAsString(java.nio.charset.StandardCharsets.UTF_8));
        return json.readTree(response.getContentAsByteArray());
    }

    MockHttpServletRequestBuilder body(MockHttpServletRequestBuilder request, Object value) throws Exception {
        return request.contentType("application/json").content(json.writeValueAsString(value));
    }

    JsonNode upload(long uid, String name, String type) throws Exception {
        var file = new org.springframework.mock.web.MockMultipartFile("file", name, type,
                java.util.Base64.getDecoder().decode(PNG_BASE64));
        var response = mvc.perform(multipart("/files/upload").file(file).header("Authorization", token(uid)))
                .andReturn().getResponse();
        assertEquals(200, response.getStatus(), response.getContentAsString(java.nio.charset.StandardCharsets.UTF_8));
        return json.readTree(response.getContentAsByteArray()).path("data");
    }

    /** 以 admin 读取模板组装合法创建载荷：首项隐患、其余不适用，不依赖被测账号的模板读取结果。 */
    ObjectNode payload(long uploader) throws Exception {
        JsonNode category = call(ADMIN, get("/safety-inspections/templates/building"), 200).path("data");
        ObjectNode payload = json.createObjectNode();
        payload.put("projectId", project);
        payload.put("title", "安责险权限回归检查");
        payload.put("categoryCode", "building");
        payload.put("inspectionTime", "2026-12-02T10:30:00");
        payload.put("location", "回归地点");
        payload.put("inspector", "回归检查人");
        payload.set("inspectorSignature", upload(uploader, "检查人签字.png", "image/png"));
        ObjectNode evidence = payload.putObject("startEvidence");
        evidence.set("photo", upload(uploader, "开始现场照片.png", "image/png"));
        ArrayNode answers = payload.putArray("answers");
        int index = 0;
        for (JsonNode question : category.path("questions")) {
            ObjectNode answer = answers.addObject();
            answer.put("questionId", question.path("id").asText());
            answer.put("answer", index == 0 ? "hazard" : "na");
            answer.put("note", index == 0 ? "回归隐患说明" : "");
            index++;
        }
        return payload;
    }

    long createAs(long uid) throws Exception {
        return call(uid, body(post("/safety-inspections"), payload(uid)), 200).path("data").path("id").asLong();
    }

    ObjectNode customerSignature(long uploader) throws Exception {
        ObjectNode request = json.createObjectNode();
        request.put("customerName", "回归验收企业");
        request.set("signature", upload(uploader, "客户签字.png", "image/png"));
        return request;
    }

    @Test
    @DisplayName("种子：权限树新增 page:safety-inspection 挂监理现场工作分组，总数 34 且全部绑定 admin")
    void permissionSeedContainsSafetyInspectionPage() {
        assertEquals(34L, db.queryForObject("select count(*) from sys_permission", Long.class));
        Long parentId = db.queryForObject("select parent_id from sys_permission where code='page:safety-inspection'", Long.class);
        assertEquals("menu:field", db.queryForObject("select code from sys_permission where id=?", String.class, parentId));
        assertEquals("安责险巡检", db.queryForObject("select name from sys_permission where code='page:safety-inspection'", String.class));
        assertEquals(34L, db.queryForObject("select count(*) from sys_role_permission rp join sys_role r on r.id=rp.role_id where r.code='admin'", Long.class));
    }

    @Test
    @DisplayName("正例：持有安责险页面权限的受管成员全端点可用")
    void permittedManagedUserCanUseAllEndpoints() throws Exception {
        assertEquals(4, call(permitted, get("/safety-inspections/templates"), 200).path("data").size());
        assertTrue(call(permitted, get("/safety-inspections/templates/building"), 200).path("data").path("questions").size() > 0);
        long id = createAs(permitted);
        assertTrue(call(permitted, get("/safety-inspections").param("projectId", String.valueOf(project)), 200)
                .path("data").path("total").asLong() >= 1);
        assertEquals(id, call(permitted, get("/safety-inspections/" + id), 200).path("data").path("id").asLong());
        var excel = mvc.perform(get("/safety-inspections/" + id + "/export").header("Authorization", token(permitted)))
                .andReturn().getResponse();
        assertEquals(200, excel.getStatus());
        assertEquals("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", excel.getContentType());
        var notice = mvc.perform(get("/safety-inspections/" + id + "/service-notice").header("Authorization", token(permitted)))
                .andReturn().getResponse();
        assertEquals(200, notice.getStatus());
        assertEquals("application/vnd.openxmlformats-officedocument.wordprocessingml.document", notice.getContentType());
        JsonNode resigned = call(permitted, body(post("/safety-inspections/" + id + "/inspector-signature"),
                upload(permitted, "检查人补签.png", "image/png")), 200).path("data");
        assertTrue(resigned.path("inspectorSignedAt").asText().length() > 0);
        JsonNode customer = call(permitted, body(post("/safety-inspections/" + id + "/customer-signature"),
                customerSignature(permitted)), 200).path("data");
        assertEquals("回归验收企业", customer.path("customerName").asText());
        call(permitted, delete("/safety-inspections/" + id), 200);
        call(permitted, get("/safety-inspections/" + id), 404);
    }

    @Test
    @DisplayName("负例：仅统计权限的受管账号全部端点 403，不落库也不删记录")
    void managedUserWithoutPermissionIsRejectedOnAllEndpoints() throws Exception {
        long id = createAs(ADMIN);
        long before = db.queryForObject("select count(*) from biz_safety_inspection where project_id=?", Long.class, project);
        JsonNode denied = call(statOnly, get("/safety-inspections/templates"), 403);
        assertEquals(403, denied.path("code").asInt());
        assertTrue(denied.path("message").asText().contains("安责险"));
        call(statOnly, get("/safety-inspections/templates/building"), 403);
        call(statOnly, get("/safety-inspections"), 403);
        call(statOnly, get("/safety-inspections/" + id), 403);
        call(statOnly, get("/safety-inspections/" + id + "/export"), 403);
        call(statOnly, get("/safety-inspections/" + id + "/service-notice"), 403);
        call(statOnly, body(post("/safety-inspections"), payload(statOnly)), 403);
        call(statOnly, body(post("/safety-inspections/" + id + "/inspector-signature"),
                upload(statOnly, "越权补签.png", "image/png")), 403);
        call(statOnly, body(post("/safety-inspections/" + id + "/customer-signature"), customerSignature(statOnly)), 403);
        call(statOnly, delete("/safety-inspections/" + id), 403);
        assertEquals(before, db.queryForObject("select count(*) from biz_safety_inspection where project_id=?", Long.class, project));
        assertEquals(1L, db.queryForObject("select count(*) from biz_safety_inspection where id=?", Long.class, id));
    }

    @Test
    @DisplayName("正例：未绑定角色的旧项目成员沿用历史规则仍可创建与删除")
    void legacyAccountWithoutRoleKeepsHistoricalAccess() throws Exception {
        call(legacy, get("/safety-inspections/templates"), 200);
        long id = createAs(legacy);
        call(legacy, get("/safety-inspections/" + id), 200);
        call(legacy, delete("/safety-inspections/" + id), 200);
    }

    @Test
    @DisplayName("正例：admin 恒放行，不受页面权限勾选影响")
    void adminBypassesPagePermission() throws Exception {
        call(ADMIN, get("/safety-inspections/templates"), 200);
        long id = createAs(ADMIN);
        assertEquals(200, mvc.perform(get("/safety-inspections/" + id + "/export").header("Authorization", token(ADMIN)))
                .andReturn().getResponse().getStatus());
        call(ADMIN, delete("/safety-inspections/" + id), 200);
    }

    @Test
    @DisplayName("撤权：旧账号补绑仅统计角色后，既有记录的签字/删除/读取通道即时关闭")
    void revokedLegacyCreatorLosesAccessImmediately() throws Exception {
        long id = createAs(legacy);
        grant(legacy, "page:inspection-problem-statistics");
        call(legacy, get("/safety-inspections/templates"), 403);
        call(legacy, get("/safety-inspections/" + id), 403);
        call(legacy, body(post("/safety-inspections/" + id + "/inspector-signature"),
                upload(legacy, "撤权补签.png", "image/png")), 403);
        call(legacy, body(post("/safety-inspections/" + id + "/customer-signature"), customerSignature(legacy)), 403);
        call(legacy, delete("/safety-inspections/" + id), 403);
        assertEquals(1L, db.queryForObject("select count(*) from biz_safety_inspection where id=?", Long.class, id));
    }

    @Test
    @DisplayName("软删角色：绑定仍在但有效权限清空，模板/创建/删除均须 403")
    void softDeletedRoleRevokesImmediately() throws Exception {
        grant(permitted, "page:work-contact");
        long id = createAs(permitted);
        db.update("update sys_role set status='inactive' where id in (select role_id from sys_user_role where user_id=?)", permitted);
        assertEquals(2L, db.queryForObject("select count(*) from sys_user_role where user_id=?", Long.class, permitted));
        call(permitted, get("/safety-inspections/templates"), 403);
        call(permitted, body(post("/safety-inspections"), payload(permitted)), 403);
        call(permitted, delete("/safety-inspections/" + id), 403);
        assertEquals(1L, db.queryForObject("select count(*) from biz_safety_inspection where id=?", Long.class, id));
    }
}