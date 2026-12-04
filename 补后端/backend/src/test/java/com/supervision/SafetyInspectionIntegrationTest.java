package com.supervision;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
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

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

@SpringBootTest(properties = {"spring.datasource.url=jdbc:h2:mem:safetyinspection;MODE=MySQL;DB_CLOSE_DELAY=-1", "app.upload.dir=target/safety-inspection-test-uploads"})
@ActiveProfiles("e2e")
@AutoConfigureMockMvc(print = org.springframework.boot.test.autoconfigure.web.servlet.MockMvcPrint.NONE)
class SafetyInspectionIntegrationTest {

    private static final long INSURANCE_PROJECT = 960001L;
    private static final long SUPERVISION_PROJECT = 960002L;
    private static final long LEGACY_PROJECT = 960003L;
    private static final long OWNER = 950001L;
    private static final long PEER = 950002L;
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate db;
    @Autowired JwtUtil jwt;

    @BeforeEach
    void setup() {
        db.update("delete from biz_safety_inspection where creator_id in (?,?)", OWNER, PEER);
        db.update("delete from biz_project_member where project_id in (?,?,?)",
                INSURANCE_PROJECT, SUPERVISION_PROJECT, LEGACY_PROJECT);
        db.update("delete from biz_project where id in (?,?,?)", INSURANCE_PROJECT, SUPERVISION_PROJECT, LEGACY_PROJECT);
        project(INSURANCE_PROJECT, "安责险隔离项目", "安责险");
        project(SUPERVISION_PROJECT, "监理隔离项目", "监理");
        project(LEGACY_PROJECT, "旧项目空类别", null);
        db.update("insert into biz_project_member(project_id,user_id,enabled,can_review) values (?,?,true,false)",
                INSURANCE_PROJECT, PEER);
        for (long id : List.of(OWNER, PEER)) {
            if (db.queryForObject("select count(*) from sys_user where id=?", Integer.class, id) == 0) {
                db.update("insert into sys_user(id,name,status) values (?,?,'active')", id, "安责险测试" + id);
            }
        }
    }

    private String token(long id) {
        return "Bearer " + jwt.generateToken(id, "安责险测试" + id, List.of());
    }

    private JsonNode call(long id, MockHttpServletRequestBuilder request, int expected) throws Exception {
        var response = mvc.perform(request.header("Authorization", token(id))).andReturn().getResponse();
        assertEquals(expected, response.getStatus(), response.getContentAsString(java.nio.charset.StandardCharsets.UTF_8));
        return json.readTree(response.getContentAsByteArray()).path("data");
    }

    private MockHttpServletRequestBuilder body(MockHttpServletRequestBuilder request, Object value) throws Exception {
        return request.contentType("application/json").content(json.writeValueAsString(value));
    }

    private JsonNode category(String code) throws Exception {
        return call(OWNER, get("/safety-inspections/templates/" + code), 200);
    }

    private void project(long id, String name, String category) {
        db.update("insert into biz_project(id,name,code,status,category,manager_id) values (?,?,?,'active',?,?)",
                id, name, "CATEGORY-TEST-" + id, category, OWNER);
    }

    private ObjectNode payload(String code, String firstAnswer) throws Exception {
        JsonNode category = category(code);
        JsonNode photo = uploadPhoto("开始现场照片.jpg");
        ObjectNode payload = json.createObjectNode();
        payload.put("projectId", INSURANCE_PROJECT);
        payload.put("title", "安责险检查-" + code);
        payload.put("categoryCode", code);
        payload.put("inspectionTime", "2026-12-01T10:30:00");
        payload.put("location", "测试地点");
        payload.put("inspector", "测试人");
        payload.set("inspectorSignature", uploadSignature("检查人签字.png"));
        ObjectNode evidence = payload.putObject("startEvidence");
        evidence.set("photo", photo);
        evidence.put("latitude", 39.9042);
        evidence.put("longitude", 116.4074);
        evidence.put("accuracy", 12.5);
        evidence.put("capturedAt", "2026-12-01T10:25:00");
        ArrayNode answers = payload.putArray("answers");
        int index = 0;
        for (JsonNode question : category.path("questions")) {
            ObjectNode answer = answers.addObject();
            answer.put("questionId", question.path("id").asText());
            answer.put("answer", index == 0 ? firstAnswer : index == 1 ? (code.equals("exhibition") ? "yes" : "safe") : "na");
            answer.put("note", index == 0 ? "现场说明" : "");
            index++;
        }
        return payload;
    }

    private int pictureReferences(org.apache.poi.xwpf.usermodel.XWPFDocument document) {
        return document.getDocument().toString().split("<a:blip", -1).length - 1;
    }

    private JsonNode uploadPhoto(String name) throws Exception {
        var file = new org.springframework.mock.web.MockMultipartFile("file", name, "image/jpeg",
                java.util.Base64.getDecoder().decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aS9sAAAAASUVORK5CYII="));
        var result = mvc.perform(multipart("/files/upload").file(file).header("Authorization", token(OWNER)))
                .andReturn().getResponse();
        assertEquals(200, result.getStatus(), result.getContentAsString(java.nio.charset.StandardCharsets.UTF_8));
        return json.readTree(result.getContentAsByteArray()).path("data");
    }

    private JsonNode uploadSignature(String name) throws Exception {
        var file = new org.springframework.mock.web.MockMultipartFile("file", name, "image/png",
                java.util.Base64.getDecoder().decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aS9sAAAAASUVORK5CYII="));
        var result = mvc.perform(multipart("/files/upload").file(file).header("Authorization", token(OWNER)))
                .andReturn().getResponse();
        assertEquals(200, result.getStatus(), result.getContentAsString(java.nio.charset.StandardCharsets.UTF_8));
        return json.readTree(result.getContentAsByteArray()).path("data");
    }

    private JsonNode submit(ObjectNode payload) throws Exception {
        return call(OWNER, body(post("/safety-inspections"), payload), 200);
    }

    @Test
    void templatesContainExactlyFourCategoriesAndAllQuestions() throws Exception {
        JsonNode categories = call(OWNER, get("/safety-inspections/templates"), 200);
        assertEquals(4, categories.size());
        assertEquals(List.of("building", "municipal", "decoration", "exhibition"),
                categories.findValuesAsText("code"));
        int total = 0;
        for (JsonNode item : categories) {
            JsonNode template = category(item.path("code").asText());
            assertTrue(template.path("questions").size() > 0);
            assertEquals(item.path("questionCount").asInt(), template.path("questions").size());
            total += template.path("questions").size();
        }
        assertEquals(403, total);
        call(OWNER, get("/safety-inspections/templates/not-exist"), 404);
    }

    @Test
    void saveWithProjectAndPersistAnswerSnapshots() throws Exception {
        JsonNode record = submit(payload("building", "hazard"));
        assertEquals(OWNER, record.path("creatorId").asLong());
        assertEquals(89, record.path("totalCount").asInt());
        assertEquals(1, record.path("hazardCount").asInt());
        assertEquals(1, record.path("majorCount").asInt());
        assertEquals(87, record.path("naCount").asInt());
        assertEquals(INSURANCE_PROJECT, record.path("projectId").asLong());
        assertEquals("安责险隔离项目", record.path("projectName").asText());
        JsonNode answers = json.readTree(record.path("answersJson").asText());
        assertEquals(89, answers.size());
        assertEquals("存在隐患", answers.get(0).path("answerLabel").asText());
        assertTrue(answers.get(0).path("hazard").asBoolean());
        assertEquals("房屋建筑", record.path("categoryName").asText());
        assertEquals(39.9042, record.path("latitude").asDouble());
        assertTrue(record.path("startPhotoUrl").asText().startsWith("/api/uploads/"));
    }

    @Test
    void startPhotoIsRequiredButLocationIsOptional() throws Exception {
        ObjectNode missingPhoto = payload("building", "safe");
        ((ObjectNode) missingPhoto.path("startEvidence")).remove("photo");
        call(OWNER, body(post("/safety-inspections"), missingPhoto), 400);
        ObjectNode missingLocation = payload("building", "safe");
        ObjectNode evidence = (ObjectNode) missingLocation.path("startEvidence");
        evidence.remove(List.of("latitude", "longitude", "accuracy", "capturedAt"));
        JsonNode record = submit(missingLocation);
        assertTrue(record.path("latitude").isNull() || record.path("latitude").isMissingNode());
        assertTrue(record.path("longitude").isNull() || record.path("longitude").isMissingNode());
        assertEquals(200, mvc.perform(get("/safety-inspections/" + record.path("id").asLong() + "/export")
                .header("Authorization", token(OWNER))).andReturn().getResponse().getStatus());
        ObjectNode partialLocation = payload("building", "safe");
        ((ObjectNode) partialLocation.path("startEvidence")).remove("longitude");
        call(OWNER, body(post("/safety-inspections"), partialLocation), 400);
        ObjectNode invalidLocation = payload("building", "safe");
        ((ObjectNode) invalidLocation.path("startEvidence")).put("latitude", 91);
        call(OWNER, body(post("/safety-inspections"), invalidLocation), 400);
        ObjectNode missingAll = payload("building", "safe");
        missingAll.remove("startEvidence");
        call(OWNER, body(post("/safety-inspections"), missingAll), 400);
    }

    @Test
    void hazardPhotoIsOptionalButOnlyAllowedForHazards() throws Exception {
        ObjectNode input = payload("building", "hazard");
        JsonNode proof = uploadPhoto("隐患证明.jpg");
        ((ObjectNode) input.path("answers").get(0)).set("photo", proof);
        JsonNode record = submit(input);
        JsonNode answer = json.readTree(record.path("answersJson").asText()).get(0);
        assertEquals(proof.path("url").asText(), answer.path("photo").path("url").asText());
        call(OWNER, get("/files/access").param("url", proof.path("url").asText()), 200);
        call(PEER, get("/files/access").param("url", proof.path("url").asText()), 200);
        assertEquals(INSURANCE_PROJECT, db.queryForObject("select project_id from biz_uploaded_file where url=?", Long.class, proof.path("url").asText()));

        ObjectNode safeWithPhoto = payload("building", "safe");
        ((ObjectNode) safeWithPhoto.path("answers").get(0)).set("photo", proof);
        call(OWNER, body(post("/safety-inspections"), safeWithPhoto), 400);
    }

    @Test
    void excelExportContainsFourCategorySheetsAndCurrentAnswers() throws Exception {
        ObjectNode input = payload("building", "hazard");
        JsonNode proof = uploadPhoto("导出证明.jpg");
        ((ObjectNode) input.path("answers").get(0)).set("photo", proof);
        JsonNode record = submit(input);
        var response = mvc.perform(get("/safety-inspections/" + record.path("id").asLong() + "/export")
                .header("Authorization", token(OWNER))).andReturn().getResponse();
        assertEquals(200, response.getStatus());
        assertEquals("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", response.getContentType());
        assertTrue(response.getHeader("Content-Disposition").contains(".xlsx"));
        try (var workbook = new org.apache.poi.xssf.usermodel.XSSFWorkbook(new java.io.ByteArrayInputStream(response.getContentAsByteArray()))) {
            assertEquals(4, workbook.getNumberOfSheets());
            assertEquals(List.of("安责险隐患排查检查清单（房屋建筑类）", "市政工程施工现场隐患排查清单",
                            "装饰装修工程施工现场隐患排查清单", "附件四：会展演出、酒店等人员密集行业"),
                    java.util.stream.IntStream.range(0, 4).mapToObj(workbook::getSheetName).toList());
            var building = workbook.getSheetAt(0);
            assertEquals(93, building.getLastRowNum() + 1);
            assertEquals("存在隐患", building.getRow(4).getCell(6).getStringCellValue());
            assertTrue(building.getRow(4).getCell(8).getStringCellValue().contains(proof.path("url").asText()));
            assertEquals("", workbook.getSheetAt(1).getRow(4).getCell(6).getStringCellValue());
            assertEquals(8, workbook.getSheetAt(3).getRow(3).getLastCellNum());
        }
        // 历史问卷无定位照片仍可导出，空值不得导致 500。
        db.update("update biz_safety_inspection set start_photo_url=null,start_photo_name=null,latitude=null,longitude=null,location_accuracy=null,location_captured_at=null where id=?", record.path("id").asLong());
        assertEquals(200, mvc.perform(get("/safety-inspections/" + record.path("id").asLong() + "/export")
                .header("Authorization", token(OWNER))).andReturn().getResponse().getStatus());
        assertEquals(200, mvc.perform(get("/safety-inspections/" + record.path("id").asLong() + "/export")
                .header("Authorization", token(PEER))).andReturn().getResponse().getStatus());
    }

    @Test
    void questionsMayBeLeftBlankOrOmitted() throws Exception {
        ObjectNode blank = payload("building", "safe");
        for (JsonNode answer : blank.path("answers")) {
            ((ObjectNode) answer).put("answer", "");
        }
        JsonNode record = submit(blank);
        assertEquals(89, record.path("totalCount").asInt());
        assertEquals(0, record.path("hazardCount").asInt());
        assertEquals(0, record.path("majorCount").asInt());
        assertEquals(0, record.path("naCount").asInt());
        JsonNode answers = json.readTree(record.path("answersJson").asText());
        assertEquals(89, answers.size());
        assertEquals("", answers.get(0).path("answer").asText());
        assertEquals("未作答", answers.get(0).path("answerLabel").asText());
        assertEquals(200, mvc.perform(get("/safety-inspections/" + record.path("id").asLong() + "/export")
                .header("Authorization", token(OWNER))).andReturn().getResponse().getStatus());

        ObjectNode omitted = payload("building", "safe");
        omitted.putArray("answers");
        JsonNode omittedRecord = submit(omitted);
        assertEquals(89, omittedRecord.path("totalCount").asInt());
        assertEquals(0, omittedRecord.path("hazardCount").asInt());
    }

    @Test
    void rejectDuplicateInvalidAndUnknownAnswers() throws Exception {
        ObjectNode duplicate = payload("building", "safe");
        ((ArrayNode) duplicate.path("answers")).add(duplicate.path("answers").get(0).deepCopy());
        call(OWNER, body(post("/safety-inspections"), duplicate), 400);

        ObjectNode invalid = payload("building", "safe");
        ((ObjectNode) invalid.path("answers").get(0)).put("answer", "unknown");
        call(OWNER, body(post("/safety-inspections"), invalid), 400);

        ObjectNode unknown = payload("building", "safe");
        ((ObjectNode) unknown.path("answers").get(0)).put("questionId", "not-in-template");
        call(OWNER, body(post("/safety-inspections"), unknown), 400);

        ObjectNode wrongCode = payload("building", "safe");
        wrongCode.put("categoryCode", "unknown");
        call(OWNER, body(post("/safety-inspections"), wrongCode), 404);
    }

    @Test
    void inspectorSignatureIsRequiredAndWordNoticeContainsHazardsAndBothSignatures() throws Exception {
        ObjectNode unsigned = payload("building", "hazard");
        unsigned.remove("inspectorSignature");
        call(OWNER, body(post("/safety-inspections"), unsigned), 400);

        JsonNode record = submit(payload("building", "hazard"));
        long id = record.path("id").asLong();
        assertTrue(record.path("inspectorSignedAt").asText().length() > 0);
        assertTrue(record.path("inspectorSignatureUrl").asText().endsWith(".png"));
        var notice = mvc.perform(get("/safety-inspections/" + id + "/service-notice")
                .header("Authorization", token(OWNER))).andReturn().getResponse();
        assertEquals(200, notice.getStatus(), notice.getContentAsString(java.nio.charset.StandardCharsets.UTF_8));
        assertEquals("application/vnd.openxmlformats-officedocument.wordprocessingml.document", notice.getContentType());
        assertTrue(notice.getHeader("Content-Disposition").contains(".docx"));
        try (var document = new org.apache.poi.xwpf.usermodel.XWPFDocument(new java.io.ByteArrayInputStream(notice.getContentAsByteArray()));
             var extractor = new org.apache.poi.xwpf.extractor.XWPFWordExtractor(document)) {
            String text = extractor.getText();
            assertTrue(text.contains("安责险服务告知单"));
            assertTrue(text.contains("服务回执"));
            assertTrue(text.contains("现场隐患描述"));
            assertTrue(text.contains("现场说明/整改建议：现场说明"));
            assertTrue(text.contains("建议 7日"));
            assertTrue(text.contains("检查人（签字）"));
            assertEquals(1, pictureReferences(document));
        }
        ObjectNode customer = json.createObjectNode();
        customer.put("customerName", "验收企业有限公司");
        customer.set("signature", uploadSignature("客户签字.png"));
        call(PEER, body(post("/safety-inspections/" + id + "/customer-signature"), customer), 403);
        JsonNode signed = call(OWNER, body(post("/safety-inspections/" + id + "/customer-signature"), customer), 200);
        assertEquals("验收企业有限公司", signed.path("customerName").asText());
        assertTrue(signed.path("customerSignedAt").asText().length() > 0);
        JsonNode reloaded = call(OWNER, get("/safety-inspections/" + id), 200);
        assertEquals("验收企业有限公司", reloaded.path("customerName").asText());
        var finalNotice = mvc.perform(get("/safety-inspections/" + id + "/service-notice")
                .header("Authorization", token(OWNER))).andReturn().getResponse();
        assertEquals(200, finalNotice.getStatus());
        try (var document = new org.apache.poi.xwpf.usermodel.XWPFDocument(new java.io.ByteArrayInputStream(finalNotice.getContentAsByteArray()));
             var extractor = new org.apache.poi.xwpf.extractor.XWPFWordExtractor(document)) {
            String text = extractor.getText();
            assertTrue(text.contains("验收企业有限公司"));
            assertTrue(text.contains("项目安全负责人（客户签字）"));
            assertEquals(2, pictureReferences(document));
        }
    }

    @Test
    void historicalUnsignedRecordMustSignBeforeExport() throws Exception {
        JsonNode record = submit(payload("building", "safe"));
        long id = record.path("id").asLong();
        db.update("update biz_safety_inspection set inspector_signature_url=null,inspector_signature_name=null,inspector_signed_at=null where id=?", id);
        var excel = mvc.perform(get("/safety-inspections/" + id + "/export")
                .header("Authorization", token(OWNER))).andReturn().getResponse();
        assertEquals(400, excel.getStatus());
        var notice = mvc.perform(get("/safety-inspections/" + id + "/service-notice")
                .header("Authorization", token(OWNER))).andReturn().getResponse();
        assertEquals(400, notice.getStatus());
        ObjectNode signature = (ObjectNode) uploadSignature("历史补签.png");
        call(PEER, body(post("/safety-inspections/" + id + "/inspector-signature"), signature), 403);
        JsonNode signed = call(OWNER, body(post("/safety-inspections/" + id + "/inspector-signature"), signature), 200);
        assertTrue(signed.path("inspectorSignedAt").asText().length() > 0);
        var signedNotice = mvc.perform(get("/safety-inspections/" + id + "/service-notice")
                .header("Authorization", token(OWNER))).andReturn().getResponse();
        assertEquals(200, signedNotice.getStatus());
    }

    @Test
    void creatorCanEditSubmittedAnswersIncludingBlanksAndChangesAreAudited() throws Exception {
        JsonNode created = submit(payload("building", "safe"));
        long id = created.path("id").asLong();
        String signatureUrl = created.path("inspectorSignatureUrl").asText();
        JsonNode proof = uploadPhoto("修改后隐患证明.jpg");
        ArrayNode answers = json.createArrayNode();
        for (JsonNode answer : json.readTree(created.path("answersJson").asText())) {
            answers.add(answer.deepCopy());
        }
        ((ObjectNode) answers.get(0)).put("answer", "hazard");
        ((ObjectNode) answers.get(0)).put("note", "修改后说明");
        ((ObjectNode) answers.get(0)).set("photo", proof);
        ((ObjectNode) answers.get(1)).put("answer", "");
        ((ObjectNode) answers.get(1)).put("note", "暂未判定");
        ((ObjectNode) answers.get(2)).put("answer", "safe");
        ObjectNode request = json.createObjectNode();
        request.set("answers", answers);

        call(PEER, body(put("/safety-inspections/" + id + "/answers"), request), 403);
        JsonNode updated = call(OWNER, body(put("/safety-inspections/" + id + "/answers"), request), 200);
        assertEquals(id, updated.path("id").asLong());
        assertEquals(signatureUrl, updated.path("inspectorSignatureUrl").asText());
        assertEquals(1, updated.path("hazardCount").asInt());
        assertEquals(1, updated.path("majorCount").asInt());
        assertEquals(86, updated.path("naCount").asInt());
        assertFalse(updated.path("updateTime").asText().isBlank());
        JsonNode reloadedAnswers = json.readTree(call(OWNER, get("/safety-inspections/" + id), 200).path("answersJson").asText());
        assertEquals("存在隐患", reloadedAnswers.get(0).path("answerLabel").asText());
        assertEquals("修改后说明", reloadedAnswers.get(0).path("note").asText());
        assertEquals(proof.path("url").asText(), reloadedAnswers.get(0).path("photo").path("url").asText());
        assertEquals("未作答", reloadedAnswers.get(1).path("answerLabel").asText());
        assertEquals(1, db.queryForObject("select count(*) from sys_operation_log where module='安责险巡检' and action='修改巡检问卷' and detail like ?", Integer.class, "%inspectionId=" + id + "%"));

        ObjectNode invalid = request.deepCopy();
        ((ObjectNode) invalid.path("answers").get(0)).put("answer", "unknown");
        call(OWNER, body(put("/safety-inspections/" + id + "/answers"), invalid), 400);
        ObjectNode incomplete = request.deepCopy();
        ((ArrayNode) incomplete.path("answers")).remove(0);
        call(OWNER, body(put("/safety-inspections/" + id + "/answers"), incomplete), 400);
        ObjectNode safeWithPhoto = request.deepCopy();
        ((ObjectNode) safeWithPhoto.path("answers").get(1)).set("photo", proof);
        call(OWNER, body(put("/safety-inspections/" + id + "/answers"), safeWithPhoto), 400);
        JsonNode unchanged = call(OWNER, get("/safety-inspections/" + id), 200);
        assertEquals("存在隐患", json.readTree(unchanged.path("answersJson").asText()).get(0).path("answerLabel").asText());
    }

    @Test
    void exhibitionUsesComplianceSemantics() throws Exception {
        JsonNode record = submit(payload("exhibition", "no"));
        assertEquals(29, record.path("totalCount").asInt());
        assertEquals(1, record.path("hazardCount").asInt());
        JsonNode answer = json.readTree(record.path("answersJson").asText()).get(0);
        assertEquals("否", answer.path("answerLabel").asText());
        assertTrue(answer.path("hazard").asBoolean());
    }

    @Test
    void listFilterAndOwnershipGuard() throws Exception {
        JsonNode record = submit(payload("building", "safe"));
        long id = record.path("id").asLong();
        JsonNode all = call(PEER, get("/safety-inspections").param("keyword", "安责险检查-building"), 200);
        assertEquals(1, all.path("total").asLong());
        JsonNode mine = call(PEER, get("/safety-inspections").param("mine", "true"), 200);
        assertEquals(0, mine.path("total").asLong());
        call(PEER, delete("/safety-inspections/" + id), 403);
        call(OWNER, delete("/safety-inspections/" + id), 200);
        call(OWNER, get("/safety-inspections/" + id), 404);
    }

    @Test
    void projectCategoryIsolationAndLegacyCompatibility() throws Exception {
        ObjectNode supervision = payload("building", "safe");
        supervision.put("projectId", SUPERVISION_PROJECT);
        call(OWNER, body(post("/safety-inspections"), supervision), 400);
        ObjectNode legacy = payload("building", "safe");
        legacy.put("projectId", LEGACY_PROJECT);
        call(OWNER, body(post("/safety-inspections"), legacy), 400);
        ObjectNode missing = payload("building", "safe");
        missing.remove("projectId");
        call(OWNER, body(post("/safety-inspections"), missing), 400);
        call(OWNER, get("/safety-inspections").param("projectId", String.valueOf(SUPERVISION_PROJECT)), 400);

        JsonNode record = submit(payload("building", "safe"));
        assertEquals(INSURANCE_PROJECT, record.path("projectId").asLong());
        JsonNode filtered = call(OWNER, get("/safety-inspections")
                .param("projectId", String.valueOf(INSURANCE_PROJECT)), 200);
        assertEquals(1, filtered.path("total").asLong());
        assertEquals("安责险隔离项目", filtered.path("list").get(0).path("projectName").asText());
    }

    @Test
    void anonymousRequestIsRejected() throws Exception {
        var response = mvc.perform(get("/safety-inspections/templates")).andReturn().getResponse();
        assertEquals(401, response.getStatus());
    }
}
