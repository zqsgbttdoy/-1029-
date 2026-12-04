package com.supervision;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import com.supervision.service.InspectionProblemLocationService;
import com.supervision.util.JwtUtil;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.*;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicLong;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

/** 隔离数据库验证空间、资料、巡检索引、可见性与并发事务。 */
@SpringBootTest(properties = {"spring.datasource.url=jdbc:h2:mem:spacetests;MODE=MySQL;DB_CLOSE_DELAY=-1", "app.upload.dir=target/space-test-uploads"})
@ActiveProfiles("e2e")
@AutoConfigureMockMvc(print = org.springframework.boot.test.autoconfigure.web.servlet.MockMvcPrint.NONE)
class ProjectSpaceIntegrationTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate db;
    @Autowired JwtUtil jwt;
    @Autowired InspectionProblemLocationService locations;
    static final AtomicLong sequence = new AtomicLong(500000);
    long author, manager, peer, outsider, project, other;
    @BeforeEach void setup() {
        author = sequence.incrementAndGet(); manager = sequence.incrementAndGet(); peer = sequence.incrementAndGet(); outsider = sequence.incrementAndGet();
        project = sequence.incrementAndGet(); other = sequence.incrementAndGet();
        for (long id : List.of(author, manager, peer, outsider)) db.update("insert into sys_user(id,name,status) values (?,?,'active')", id, "空间测试" + id);
        db.update("insert into biz_project(id,name,code,status,manager_id) values (?,?,?,'active',?)", project, "空间测试项目", "SP" + project, manager);
        db.update("insert into biz_project(id,name,code,status,manager_id) values (?,?,?,'active',?)", other, "其他项目", "SP" + other, outsider);
        for (long id : List.of(author, peer)) db.update("update sys_user set project_id=? where id=?", project, id);
    }
    String token(long uid) { return "Bearer " + jwt.generateToken(uid, "空间测试", List.of()); }
    JsonNode call(long uid, MockHttpServletRequestBuilder req, int expected) throws Exception {
        var response = mvc.perform(req.header("Authorization", token(uid))).andReturn().getResponse();
        assertEquals(expected, response.getStatus(), response.getContentAsString(java.nio.charset.StandardCharsets.UTF_8));
        return json.readTree(response.getContentAsByteArray()).path("data");
    }
    MockHttpServletRequestBuilder body(MockHttpServletRequestBuilder req, Object value) throws Exception { return req.contentType("application/json").content(json.writeValueAsString(value)); }
    Map<String,Object> nodeBody(Long parent, String type, String code) {
        var v = new LinkedHashMap<String,Object>(); v.put("projectId", project); v.put("parentId", parent); v.put("nodeType", type); v.put("code", code); v.put("name", code); return v;
    }
    JsonNode node(Long parent, String type, String code) throws Exception { return call(manager, body(post("/project-spaces"), nodeBody(parent, type, code)), 200); }
    JsonNode[] rooms() throws Exception {
        var b = node(null,"building","1号楼"); var f = node(b.path("id").asLong(),"floor","B1");
        return new JsonNode[]{b, f, node(f.path("id").asLong(),"room","001"), node(f.path("id").asLong(),"room","A-002")};
    }
    JsonNode summary(long uid, JsonNode n) throws Exception { return call(uid, get("/project-spaces/" + n.path("id").asLong() + "/summary"),200); }
    JsonNode status(JsonNode n, String status) throws Exception {
        n = call(manager, get("/project-spaces/" + n.path("id").asLong()),200);
        return call(manager, body(put("/project-spaces/" + n.path("id").asLong() + "/status"), Map.of("status",status,"lockVersion",n.path("lockVersion").asLong())),200);
    }
    ObjectNode checklist(Long... ids) {
        ObjectNode root = json.createObjectNode(); root.put("version",1);
        ObjectNode item = root.putArray("items").addObject(); item.put("id","item-1"); item.put("problemType","安全问题"); item.put("content","检查临边防护"); item.put("result","noncompliant");
        ObjectNode p = item.putArray("problems").addObject(); p.put("id","problem-1"); p.put("description","防护缺失"); p.putArray("attachments");
        for (long id : ids) p.withArray("spaceIds").add(id);
        if (ids.length == 0) p.putArray("spaceIds");
        p.putArray("spaceSnapshots").addObject().put("spaceId",ids.length == 0 ? 1 : ids[0]).put("path","伪造路径"); return root;
    }
    /** v2 检查项显式位置；快照故意伪造，验证服务器不信任客户端路径。 */
    ObjectNode v2(String result, Long... ids) {
        ObjectNode root = json.createObjectNode(); root.put("version",2);
        ObjectNode item = root.putArray("items").addObject(); item.put("id","item-1"); item.put("problemType","安全问题"); item.put("content","检查临边防护"); item.put("result",result);
        item.putArray("photos"); item.putArray("problems");
        for (long id : ids) item.withArray("spaceIds").add(id);
        if (ids.length == 0) item.putArray("spaceIds");
        item.putArray("spaceSnapshots").addObject().put("spaceId",ids.length == 0 ? 1 : ids[0]).put("path","伪造路径"); return root;
    }
    ObjectNode item(JsonNode record) throws Exception { return (ObjectNode)json.readTree(record.path("checklist").asText()).path("items").get(0); }
    /** 更新载荷保留两个问题（不带位置）：索引按 问题×位置 展开，无问题项不产生索引行。 */
    ObjectNode withProblems(ObjectNode root) {
        ArrayNode problems = ((ObjectNode)root.path("items").get(0)).withArray("problems");
        for (String pid : List.of("p1","p2")) { ObjectNode p = problems.addObject(); p.put("id",pid); p.put("description","问题"+pid); p.putArray("attachments"); }
        return root;
    }
    ObjectNode problem(JsonNode record) throws Exception { return (ObjectNode)json.readTree(record.path("checklist").asText()).path("items").get(0).path("problems").get(0); }
    int indexCount(long id) { return db.queryForObject("select count(*) from biz_inspection_problem_location where inspection_id=?",Integer.class,id); }
    /** 绕过保存链路直接写入历史 v1 正文，模拟存量数据。 */
    long legacyRecord(String checklist) {
        long id = sequence.incrementAndGet();
        db.update("insert into biz_daily_inspection(id,code,project_id,inspection_date,inspector_id,location,content,status,checklist,lock_version) values (?,?,?,DATE '2026-11-19',?,?,'历史巡检','recorded',?,0)",
                id,"LEGACY-"+id,project,author,"A区",checklist);
        return id;
    }
    JsonNode inspection(ObjectNode checklist, String status) throws Exception {
        return call(author, body(post("/daily-inspections").header("Idempotency-Key",UUID.randomUUID().toString()), Map.of("projectId",project,"inspectionDate","2026-11-19","status",status,"checklist",checklist.toString())),200);
    }
    JsonNode updateInspection(JsonNode record, ObjectNode checklist, int expected) throws Exception {
        return call(author,body(put("/daily-inspections/" + record.path("id").asLong()).header("X-Record-Version",record.path("lockVersion").asLong()),Map.of("checklist",checklist.toString())),expected);
    }
    JsonNode problems(long uid, JsonNode n, String scope) throws Exception { return call(uid,get("/project-spaces/" + n.path("id").asLong() + "/inspection-problems").param("scope",scope),200); }
    @Test void hierarchyUniquenessVersionBatchAndIsolation() throws Exception {
        var r = rooms(); long floor = r[1].path("id").asLong();
        call(author,body(post("/project-spaces"),nodeBody(null,"building","拒绝")),403);
        call(outsider,get("/project-spaces").param("projectId",String.valueOf(project)),403);
        call(outsider,get("/project-spaces/" + r[2].path("id").asLong() + "/summary"),403);
        call(manager,body(post("/project-spaces"),nodeBody(null,"room","非法层级")),400);
        call(manager,body(post("/project-spaces"),nodeBody(floor,"room","001")),409);
        var body = nodeBody(floor,"room","A-003"); body.put("lockVersion",r[3].path("lockVersion").asLong());
        var updated = call(manager,body(put("/project-spaces/" + r[3].path("id").asLong()),body),200);
        assertTrue(updated.path("lockVersion").asLong() > r[3].path("lockVersion").asLong());
        call(manager,body(put("/project-spaces/" + r[3].path("id").asLong()),body),409);
        call(manager,body(post("/project-spaces/batch"),Map.of("projectId",project,"nodes",List.of(nodeBody(floor,"room","004"),nodeBody(floor,"room","001")))),409);
        assertEquals(2,summary(manager,r[1]).path("roomCount").asInt());
        var b2 = node(null,"building","2号楼"); var f2 = node(b2.path("id").asLong(),"floor","屋面"); node(f2.path("id").asLong(),"room","001");
        var disabled = status(r[0],"disabled");
        assertEquals(0,call(author,get("/project-spaces").param("projectId",String.valueOf(project)).param("parentId",String.valueOf(floor)).param("selectable","true"),200).path("total").asInt());
        status(r[2],"disabled"); status(disabled,"active");
        assertFalse(call(author,get("/project-spaces/"+r[2].path("id").asLong()),200).path("effectiveActive").asBoolean());
    }
    @Test void problemsRoundTripSnapshotsVisibilityRemovalAndLegacy() throws Exception {
        var r = rooms(); long floor = r[1].path("id").asLong(), a = r[2].path("id").asLong(), b = r[3].path("id").asLong();
        var record = inspection(checklist(a,b,floor),"draft");
        // v1 问题位置合并到检查项；问题不再持有位置，快照以服务器为准
        assertEquals(2,json.readTree(record.path("checklist").asText()).path("version").asInt());
        assertEquals(3,item(record).path("spaceIds").size());
        assertFalse(record.path("checklist").asText().contains("伪造路径")); assertFalse(problem(record).has("spaceIds"));
        assertEquals(1,summary(author,r[0]).path("problemCount").asInt()); assertEquals(0,summary(manager,r[0]).path("problemCount").asInt());
        assertEquals(0,problems(peer,r[1],"subtree").path("total").asInt());
        record = call(author,post("/daily-inspections/"+record.path("id").asLong()+"/submit").header("X-Record-Version",record.path("lockVersion").asLong()),200);
        assertEquals(1,problems(peer,r[1],"subtree").path("total").asInt());
        assertEquals(1,problems(peer,r[2],"ancestors").path("total").asInt());
        assertTrue(problems(peer,r[0],"subtree").path("list").get(0).path("sourceUrl").asText().contains("problemId=problem-1"));
        var snapshots = item(record).path("spaceSnapshots");
        var room = call(manager,get("/project-spaces/"+a),200); var update = nodeBody(floor,"room","NEW-001"); update.put("lockVersion",room.path("lockVersion").asLong());
        call(manager,body(put("/project-spaces/"+a),update),200); status(r[0],"disabled");
        // 缺省不清空：请求不带检查项位置时继承历史位置与原快照
        ObjectNode legacy = (ObjectNode)json.readTree(record.path("checklist").asText()); ((ObjectNode)legacy.path("items").get(0)).remove(List.of("spaceIds","spaceSnapshots"));
        record = updateInspection(record,legacy,200); assertEquals(snapshots,item(record).path("spaceSnapshots"));
        // 旧客户端 v1 的空问题位置不能清除 v2 检查项层独有位置
        record = updateInspection(record,checklist(),200); assertEquals(3,item(record).path("spaceIds").size());
        call(author,body(post("/daily-inspections").header("Idempotency-Key",UUID.randomUUID().toString()),Map.of("projectId",project,"inspectionDate","2026-11-19","checklist",checklist(a).toString())),400);
        // 显式空数组才清空；删除最后一个问题保留不符合
        record = updateInspection(record,v2("noncompliant"),200);
        assertEquals("noncompliant",item(record).path("result").asText()); assertEquals(0,item(record).path("problems").size());
        assertEquals(0,problems(peer,r[0],"subtree").path("total").asInt());
        var n = call(manager,get("/project-spaces/"+a),200); call(manager,delete("/project-spaces/"+a).param("lockVersion",n.path("lockVersion").asText()),409);
        assertEquals(0,indexCount(record.path("id").asLong()));
    }
    @Test void rejectedAssociationRollsBackBodyAndIndexAndDeleteRemovesIndex() throws Exception {
        var r = rooms(); long a = r[2].path("id").asLong(); var rec = inspection(checklist(a),"draft");
        var external = nodeBody(null,"building","其他楼"); external.put("projectId",other);
        long foreign = call(outsider,body(post("/project-spaces"),external),200).path("id").asLong();
        updateInspection(rec,checklist(a,foreign),400);
        assertEquals(rec.path("checklist"),call(author,get("/daily-inspections/"+rec.path("id").asLong()),200).path("checklist"));
        assertEquals(1,summary(author,r[0]).path("problemCount").asInt());
        call(author,delete("/daily-inspections/"+rec.path("id").asLong()).header("X-Record-Version",rec.path("lockVersion").asLong()),200);
        assertEquals(0,summary(author,r[0]).path("problemCount").asInt());
    }
    @Test void itemLevelLocationsThreeStatesProblemCountsAndInheritance() throws Exception {
        var r = rooms(); long a = r[2].path("id").asLong(), b = r[3].path("id").asLong();
        // 无问题检查项也可绑定位置：未检查允许提交，空间仍进入引用保护
        var record = inspection(v2("unchecked",a),"draft");
        assertEquals("unchecked",item(record).path("result").asText());
        assertEquals(0,indexCount(record.path("id").asLong()));
        var n = call(manager,get("/project-spaces/"+a),200);
        call(manager,delete("/project-spaces/"+a).param("lockVersion",n.path("lockVersion").asText()),409);
        record = call(author,post("/daily-inspections/"+record.path("id").asLong()+"/submit").header("X-Record-Version",record.path("lockVersion").asLong()),200);
        assertEquals("recorded",record.path("status").asText());
        // 有问题自动不符合；全部问题继承检查项位置，快照以服务器为准
        var two = v2("compliant",a,b); var owner = (ObjectNode)two.path("items").get(0);
        owner.withArray("problems").addObject().put("id","p1").put("description","问题一").putArray("attachments");
        owner.withArray("problems").addObject().put("id","p2").put("description","问题二").putArray("attachments");
        record = updateInspection(record,two,200);
        assertEquals("noncompliant",item(record).path("result").asText());
        assertFalse(record.path("checklist").asText().contains("伪造路径")); assertFalse(problem(record).has("spaceIds"));
        assertEquals(4,indexCount(record.path("id").asLong()));
        var list = problems(peer,r[1],"subtree");
        assertEquals(2,list.path("total").asInt());
        assertEquals("noncompliant",list.path("list").get(0).path("checkResult").asText());
        assertEquals(2,list.path("list").get(0).path("problemCount").asInt());
        assertEquals(2,list.path("list").get(0).path("spaceSnapshots").size());
        // 删除最后一个问题保留不符合，不自动改判；索引随问题清空
        record = updateInspection(record,v2("noncompliant",a,b),200);
        assertEquals("noncompliant",item(record).path("result").asText());
        assertEquals(0,item(record).path("problems").size());
        assertEquals(0,indexCount(record.path("id").asLong()));
        assertEquals(0,problems(peer,r[1],"subtree").path("total").asInt());
    }
    @Test void legacyMergeRebuildIsIdempotentAndReadDoesNotRewriteBody() throws Exception {
        var r = rooms(); long a = r[2].path("id").asLong(), b = r[3].path("id").asLong(), floor = r[1].path("id").asLong();
        ObjectNode root = json.createObjectNode(); root.put("version",1);
        ObjectNode item = root.putArray("items").addObject(); item.put("id","item-1"); item.put("content","检查临边防护"); item.put("result","compliant");
        ObjectNode p1 = item.withArray("problems").addObject(); p1.put("id","p1"); p1.put("description","问题一"); p1.putArray("attachments");
        p1.withArray("spaceIds").add(a).add(b); p1.withArray("spaceSnapshots").addObject().put("spaceId",a).put("path","历史路径A");
        ObjectNode p2 = item.withArray("problems").addObject(); p2.put("id","p2"); p2.put("description","问题二"); p2.putArray("attachments");
        p2.withArray("spaceIds").add(b).add(floor); p2.withArray("spaceSnapshots").addObject().put("spaceId",b).put("path","历史路径B");
        long id = legacyRecord(root.toString());
        assertTrue(locations.rebuildIfLegacy(id));
        assertEquals(6,indexCount(id));
        // 重建不改写正文，重复执行仍幂等
        assertTrue(locations.rebuildIfLegacy(id));
        assertEquals(6,indexCount(id));
        assertEquals(root.toString(),db.queryForObject("select checklist from biz_daily_inspection where id=?",String.class,id));
        // 读取输出 v2 合并视图：去重继承、自动不符合、保留历史快照；不写回数据库
        var view = call(author,get("/daily-inspections/"+id),200);
        assertEquals(2,json.readTree(view.path("checklist").asText()).path("version").asInt());
        assertEquals(3,item(view).path("spaceIds").size());
        assertEquals("noncompliant",item(view).path("result").asText());
        assertTrue(view.path("checklist").asText().contains("历史路径A"));
        assertFalse(item(view).path("problems").get(0).has("spaceIds"));
        assertEquals(root.toString(),db.queryForObject("select checklist from biz_daily_inspection where id=?",String.class,id));
        var n = call(manager,get("/project-spaces/"+a),200);
        call(manager,delete("/project-spaces/"+a).param("lockVersion",n.path("lockVersion").asText()),409);
        // v2 正文由保存链路维护，启动重建直接跳过
        var fresh = inspection(v2("unchecked"),"draft");
        assertFalse(locations.rebuildIfLegacy(fresh.path("id").asLong()));
    }
    @Test void mergedOverFiftyLocationsOnlyKeepOrReduce() throws Exception {
        var b = node(null,"building","超限楼"); var f = node(b.path("id").asLong(),"floor","1"); long floor = f.path("id").asLong();
        List<Object[]> rows = new ArrayList<>(); List<Long> ids = new ArrayList<>();
        for (int i=0;i<61;i++) { long sid = sequence.incrementAndGet(); ids.add(sid); String code = String.format("%03d",i);
            rows.add(new Object[]{sid,project,floor,"space:"+floor,code,code,code,"/"+b.path("id").asLong()+"/"+floor+"/"+sid+"/"}); }
        db.batchUpdate("insert into biz_project_space(id,project_id,parent_id,node_type,scope_key,code,normalized_code,name,id_path,sort_order,status,ever_referenced,lock_version) values (?,?,?,'room',?,?,?,?,?,0,'active',false,0)",rows);
        ObjectNode root = json.createObjectNode(); root.put("version",1);
        ObjectNode item = root.putArray("items").addObject(); item.put("id","item-1"); item.put("content","检查临边防护"); item.put("result","noncompliant");
        ObjectNode p1 = item.withArray("problems").addObject(); p1.put("id","p1"); p1.put("description","问题一"); p1.putArray("attachments");
        ObjectNode p2 = item.withArray("problems").addObject(); p2.put("id","p2"); p2.put("description","问题二"); p2.putArray("attachments");
        for (int i=0;i<60;i++) (i<30?p1:p2).withArray("spaceIds").add(ids.get(i));
        long id = legacyRecord(root.toString());
        assertTrue(locations.rebuildIfLegacy(id));
        assertEquals(120,indexCount(id));
        var record = call(author,get("/daily-inspections/"+id),200);
        assertEquals(60,item(record).path("spaceIds").size());
        // 历史合并超限：原样保留允许，新增拒绝，减少允许；问题保留后索引仍按 问题×位置 展开
        record = updateInspection(record,withProblems(v2("noncompliant",ids.subList(0,60).toArray(Long[]::new))),200);
        assertEquals(60,item(record).path("spaceIds").size());
        assertEquals(120,indexCount(id));
        updateInspection(record,withProblems(v2("noncompliant",ids.toArray(Long[]::new))),400);
        record = updateInspection(record,withProblems(v2("noncompliant",ids.subList(0,55).toArray(Long[]::new))),200);
        assertEquals(55,item(record).path("spaceIds").size());
        assertEquals(110,indexCount(id));
    }
    @Test void documentsDeduplicatePublicScopeFileAuthorizationAndOptimisticLock() throws Exception {
        var r = rooms();
        var upload = mvc.perform(multipart("/files/upload").file(new MockMultipartFile("file","图纸.pdf","application/pdf",new byte[]{1,2,3})).header("Authorization",token(author))).andReturn().getResponse();
        assertEquals(200,upload.getStatus()); String url = json.readTree(upload.getContentAsByteArray()).path("data").path("url").asText();
        var body = new LinkedHashMap<String,Object>(Map.of("projectId",project,"name","图纸","category","图纸","filePath",url,"fileName","图纸.pdf","spaceIds",List.of(r[2].path("id").asLong(),r[3].path("id").asLong())));
        String key = UUID.randomUUID().toString();
        var doc = call(author,body(post("/space-documents").header("Idempotency-Key",key),body),200);
        assertEquals(doc.path("id"),call(author,body(post("/space-documents").header("Idempotency-Key",key),body),200).path("id"));
        assertEquals(3,doc.path("fileSize").asInt()); assertEquals(1,summary(peer,r[1]).path("documentCount").asInt());
        call(peer,get("/files/access").param("url",url),200); call(outsider,get("/files/access").param("url",url),403);
        body.put("lockVersion",doc.path("lockVersion").asLong()); body.put("spaceIds",List.of(r[0].path("id").asLong()));
        call(peer,body(put("/space-documents/"+doc.path("id").asLong()),body),403);
        var updated = call(author,body(put("/space-documents/"+doc.path("id").asLong()),body),200);
        assertTrue(updated.path("lockVersion").asLong() > doc.path("lockVersion").asLong());
        call(author,body(put("/space-documents/"+doc.path("id").asLong()),body),409);
        assertEquals(1,call(peer,get("/space-documents").param("projectId",String.valueOf(project)).param("spaceId",r[2].path("id").asText()).param("scope","ancestors"),200).path("total").asInt());
        assertEquals(0,call(peer,get("/space-documents").param("projectId",String.valueOf(project)).param("spaceId",r[2].path("id").asText()).param("scope","self"),200).path("total").asInt());
        call(author,delete("/space-documents/"+doc.path("id").asLong()).param("lockVersion",updated.path("lockVersion").asText()),200);
        assertEquals(0,summary(peer,r[0]).path("documentCount").asInt()); call(peer,get("/files/access").param("url",url),403);
        assertEquals(1,db.queryForObject("select count(*) from biz_space_document_location where document_id=?",Integer.class,doc.path("id").asLong()));
    }
    @Test void concurrentDuplicateCreatesOnlyOneNode() throws Exception {
        var pool = Executors.newFixedThreadPool(2);
        try {
            var start = new CountDownLatch(1); List<Future<Integer>> futures = new ArrayList<>();
            for (int i=0;i<2;i++) futures.add(pool.submit(() -> { start.await(); return mvc.perform(body(post("/project-spaces"),nodeBody(null,"building","并发楼")).header("Authorization",token(manager))).andReturn().getResponse().getStatus(); }));
            start.countDown(); var statuses = new ArrayList<Integer>(); for (var f : futures) statuses.add(f.get(30,TimeUnit.SECONDS)); Collections.sort(statuses);
            assertEquals(List.of(200,409),statuses);
            assertEquals(1,db.queryForObject("select count(*) from biz_project_space where project_id=?",Integer.class,project));
        } finally { pool.shutdownNow(); }
    }
    @Test void sixThousandRoomsStillPageSearchAndCountWithoutJsonScan() throws Exception {
        var b = node(null,"building","规模楼"); var f = node(b.path("id").asLong(),"floor","1"); long floor = f.path("id").asLong();
        String prefix = "/"+b.path("id").asLong()+"/"+floor+"/"; List<Object[]> rows = new ArrayList<>();
        for (int i=0;i<6000;i++) { long id = sequence.incrementAndGet(); String code = String.format("%04d",i); rows.add(new Object[]{id,project,floor,"space:"+floor,code,code,code,prefix+id+"/"}); }
        db.batchUpdate("insert into biz_project_space(id,project_id,parent_id,node_type,scope_key,code,normalized_code,name,id_path,sort_order,status,ever_referenced,lock_version) values (?,?,?,'room',?,?,?,?,?,0,'active',false,0)",rows);
        long start = System.nanoTime();
        JsonNode page = call(author,get("/project-spaces").param("projectId",String.valueOf(project)).param("parentId",String.valueOf(floor)).param("pageNum","2").param("pageSize","30"),200);
        assertEquals(30,page.path("list").size()); assertEquals(6000,page.path("total").asInt());
        assertEquals(6000,summary(author,b).path("roomCount").asInt());
        JsonNode search = call(author,get("/project-spaces/search").param("projectId",String.valueOf(project)).param("keyword","5999").param("selectable","true"),200);
        assertEquals(1,search.path("total").asInt());
        assertTrue((System.nanoTime()-start)/1_000_000 < 15000,"6000 房间分页统计搜索超过 15 秒");
    }
}
