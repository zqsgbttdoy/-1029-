package com.supervision.service;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import com.supervision.dto.InspectionProblemStatisticsDtos.*;
import com.supervision.exception.BusinessException;
import com.supervision.repository.InspectionProblemStatisticsRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.time.temporal.TemporalAdjusters;
import java.util.*;
import java.util.function.Consumer;

/** 清单为唯一事实源；空间索引只辅助检索，不决定问题是否存在。 */
@Service
@RequiredArgsConstructor
@Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
public class InspectionProblemStatisticsService {
    private final InspectionProblemStatisticsRepository repo;
    private final InspectionChecklist checklists;
    private final InspectionProblemKeywordClassifier classifier;
    private final PagePermissionService permissions;
    private final ProjectAccessService access;
    private final ProjectSpaceService spaceService;
    private final ObjectMapper mapper;
    static final int RECORD_LIMIT = 10000, PROBLEM_LIMIT = 100000, JSON_LIMIT = 64000000;
    static final int EXPORT_ROWS = 10000, EXPORT_BYTES = 16 * 1024 * 1024;
    private static final String NO_STATE = "暂无整改状态数据";

    private static class Acc {
        final Filter filter;
        final OffsetDateTime time = OffsetDateTime.now();
        long total, records, unknownFinders, linked, attachments, unmatched, emptyText, emptyRecords, parsed, chars;
        final Map<String, Long> warnings = new TreeMap<>(), unknownSpaces = new LinkedHashMap<>();
        final Map<String, Group> projects = new HashMap<>(), spaces = new HashMap<>(), finders = new HashMap<>(), keywords = new HashMap<>();
        final Map<LocalDate, Long> trend = new TreeMap<>();
        final List<Problem> rows = new ArrayList<>();
        List<Option> projectOptions = List.of();
        Acc(Filter f) { filter = f; for (String k : List.of("unlinked", "unspecified", "unresolved")) unknownSpaces.put(k, 0L); }
    }
    private static void add(Map<String, Group> groups, String key, Long id, Long project, String name) {
        Group old = groups.get(key); groups.put(key, new Group(key, id, project, name, old == null ? 1 : old.problemCount() + 1));
    }
    private static void increment(Map<String, Long> counts, String key) { counts.merge(key, 1L, Long::sum); }
    private static List<Group> ordered(Map<String, Group> groups) {
        return groups.values().stream().sorted(Comparator.comparingLong(Group::problemCount).reversed()
                .thenComparing(Group::id, Comparator.nullsLast(Comparator.naturalOrder())).thenComparing(Group::key)).toList();
    }
    private static Ranking rank(Map<String, Group> groups) {
        var list = ordered(groups); var top = list.stream().limit(10).toList(); return new Ranking(top, list.size(), top.size(), 10);
    }
    private static Rectification state(long n) { return new Rectification(false, NO_STATE, n, null, null, null); }
    private Meta meta(Acc a) { return new Meta(a.filter, a.time, InspectionProblemKeywordClassifier.VERSION, a.warnings, a.emptyRecords); }
    public Overview overview(Filter f) { return view(scan(f, -1, 0, null)); }
    public Map<String, Object> problems(Filter f) {
        Acc a = scan(f, (long)(f.getPageNum() - 1) * f.getPageSize(), f.getPageSize(), null);
        return Map.of("list", a.rows, "total", a.total, "pageNum", f.getPageNum(), "pageSize", f.getPageSize(), "meta", meta(a));
    }
    public Options options(Filter original) {
        Acc a = scan(original.optionsOnly(), -1, 0, null);
        List<Option> finders = ordered(a.finders).stream().filter(g -> g.id() != null).map(g -> new Option(g.id(), g.name())).toList();
        return new Options(a.projectOptions, finders, a.unknownFinders, classifier.rules(), InspectionProblemKeywordClassifier.VERSION, state(a.total), meta(a));
    }
    private Overview view(Acc a) {
        long known = a.finders.values().stream().filter(g -> g.id() != null).count();
        Summary summary = new Summary(a.total, a.records, a.projects.size(), known, a.unknownFinders, a.linked, a.total - a.linked, a.attachments);
        List<Trend> trend = new ArrayList<>();
        LocalDate bucket = bucket(a.filter.getFrom(), a.filter.getGranularity());
        while (!bucket.isAfter(a.filter.getTo())) {
            LocalDate next = switch (a.filter.getGranularity()) { case "week" -> bucket.plusWeeks(1); case "month" -> bucket.plusMonths(1); default -> bucket.plusDays(1); };
            trend.add(new Trend(bucket.toString(), bucket.isBefore(a.filter.getFrom()) ? a.filter.getFrom() : bucket,
                    next.minusDays(1).isAfter(a.filter.getTo()) ? a.filter.getTo() : next.minusDays(1), a.trend.getOrDefault(bucket, 0L)));
            bucket = next;
        }
        return new Overview(meta(a), summary, trend, rank(a.projects), rank(a.spaces), rank(a.finders), a.unknownSpaces,
                new Keywords(ordered(a.keywords), a.unmatched, a.emptyText), state(a.total));
    }
    public static LocalDate bucket(LocalDate date, String granularity) {
        return switch (granularity) { case "week" -> date.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY)); case "month" -> date.withDayOfMonth(1); default -> date; };
    }
    private Acc scan(Filter f, long offset, int size, Consumer<Problem> sink) {
        permissions.require(PagePermissionService.INSPECTION_STATISTICS); f.validated();
        if (!f.getKeywordKey().isEmpty() && classifier.rules().stream().noneMatch(r -> r.key().equals(f.getKeywordKey())))
            throw new BusinessException(400, "关键词词条不存在");
        if (f.getProjectId() != null) access.requireCategory(f.getProjectId(), ProjectAccessService.SUPERVISION);
        List<Long> projects = access.projectIds(false, ProjectAccessService.SUPERVISION); Long uid = access.currentUser().getId();
        Set<Long> scope = f.getSpaceId() == null ? null : new HashSet<>(spaceService.range(f.getProjectId(), f.getSpaceId(), f.getSpaceScope()));
        Acc a = new Acc(f); a.projectOptions = repo.projects(projects);
        Map<Long, String> projectNames = new HashMap<>(); a.projectOptions.forEach(p -> projectNames.put(p.id(), p.name()));
        if (projects.isEmpty()) return a;
        if (repo.count(f, uid) > RECORD_LIMIT) throw tooLarge();
        LocalDate lastDate = null; Long lastId = null;
        while (true) {
            List<RecordRow> batch = repo.batch(f, uid, lastDate, lastId); if (batch.isEmpty()) break;
            Map<Long, ObjectNode> parsed = new HashMap<>(); Set<Long> spaceIds = new HashSet<>(), userIds = new HashSet<>();
            Set<Long> batchProjects = new HashSet<>();
            for (RecordRow r : batch) {
                batchProjects.add(r.projectId()); if (r.inspectorId() != null) userIds.add(r.inspectorId());
                a.chars += r.checklist() == null ? 0 : r.checklist().length(); if (a.chars > JSON_LIMIT) throw tooLarge();
                ObjectNode root;
                try { root = checklists.parse(r.checklist()); }
                catch (BusinessException e) { throw new BusinessException(409, "巡检“" + r.code() + "”检查清单损坏，请核对后重试统计"); }
                parsed.put(r.id(), root); if (root.path("items").isEmpty()) a.emptyRecords++;
                for (JsonNode item : root.path("items")) {
                    item.path("spaceIds").forEach(n -> spaceIds.add(n.asLong()));
                    for (JsonNode p : item.path("problems")) {
                        if (++a.parsed > PROBLEM_LIMIT) throw tooLarge();
                        Long id = finder(p); if (id != null) userIds.add(id);
                    }
                }
            }
            Map<Long, String> names = repo.users(userIds);
            Map<Long, SpaceRow> spaces = repo.spaces(spaceIds, batchProjects);
            Set<Long> ancestors = new HashSet<>(); spaces.values().forEach(s -> ancestors.addAll(pathIds(s.path())));
            ancestors.removeAll(spaces.keySet()); spaces.putAll(repo.spaces(ancestors, batchProjects));
            Map<Long, Set<LinkRow>> links = new HashMap<>();
            repo.links(batch.stream().map(RecordRow::id).toList(), batchProjects).forEach(l -> links.computeIfAbsent(l.inspectionId(), k -> new HashSet<>()).add(l));
            for (RecordRow r : batch) {
                long before = a.total; Set<LinkRow> indexed = links.getOrDefault(r.id(), new HashSet<>());
                for (JsonNode item : parsed.get(r.id()).path("items")) {
                    List<Long> locations = new ArrayList<>(); item.path("spaceIds").forEach(n -> locations.add(n.asLong()));
                    for (JsonNode p : item.path("problems")) {
                        for (long sid : locations) if (!indexed.remove(new LinkRow(r.id(), item.path("id").asText(), p.path("id").asText(), sid))) increment(a.warnings, "missingLocationIndex");
                        process(a, r, item, p, locations, spaces, names, projectNames, scope, offset, size, sink);
                    }
                }
                if (!indexed.isEmpty()) a.warnings.merge("staleLocationIndex", (long)indexed.size(), Long::sum);
                if (a.total > before) a.records++;
            }
            RecordRow tail = batch.get(batch.size() - 1); lastDate = tail.date(); lastId = tail.id();
        }
        return a;
    }
    private static BusinessException tooLarge() { return new BusinessException(422, "统计范围过大，请缩小项目或日期范围后重试"); }
    private static Long finder(JsonNode p) {
        JsonNode id = p.path("foundById"); return id.isIntegralNumber() && id.canConvertToLong() && id.asLong() > 0 && id.asLong() <= 9007199254740991L ? id.asLong() : null;
    }
    private static List<Long> pathIds(String path) {
        if (path == null || !path.matches("/(?:[1-9][0-9]*/)+")) return List.of();
        try { return Arrays.stream(path.split("/")).filter(s -> !s.isEmpty()).map(Long::valueOf).toList(); }
        catch (NumberFormatException e) { return List.of(); }
    }
    private static boolean validSpace(SpaceRow node, Long project, Map<Long, SpaceRow> spaces) {
        if (node == null || !project.equals(node.projectId()) || "inactive".equals(node.status())) return false;
        var path = pathIds(node.path());
        if (path.isEmpty() || !path.get(path.size() - 1).equals(node.id())) return false;
        if (path.size() > 3) return false;
        String prefix = "/";
        for (int i = 0; i < path.size(); i++) {
            SpaceRow ancestor = spaces.get(path.get(i)); prefix += path.get(i) + "/";
            if (ancestor == null || !project.equals(ancestor.projectId()) || "inactive".equals(ancestor.status())
                    || !Objects.equals(ancestor.parentId(), i == 0 ? null : path.get(i - 1))
                    || !List.of("building", "floor", "room").get(i).equals(ancestor.type()) || !prefix.equals(ancestor.path())) return false;
        }
        return true;
    }
    private static String spaceName(SpaceRow node, Map<Long, SpaceRow> spaces, String projectName) {
        List<String> labels = new ArrayList<>(); labels.add(projectName); boolean disabled = false;
        for (Long id : pathIds(node.path())) { SpaceRow n = spaces.get(id); labels.add(n.name()); if (!"active".equals(n.status())) disabled = true; }
        return String.join(" / ", labels) + (disabled ? "（停用）" : "");
    }
    private void process(Acc a, RecordRow r, JsonNode item, JsonNode p, List<Long> locations, Map<Long, SpaceRow> spaces,
                         Map<Long, String> names, Map<Long, String> projectNames, Set<Long> scope, long offset, int size, Consumer<Problem> sink) {
        Filter f = a.filter; Long found = finder(p);
        if (f.getFoundById() != null && !f.getFoundById().equals(found) || f.isUnknownFinder() && found != null) return;
        boolean linked = !locations.isEmpty();
        if ("linked".equals(f.getLocationMode()) && !linked || "unlinked".equals(f.getLocationMode()) && linked) return;
        List<Long> valid = locations.stream().filter(id -> validSpace(spaces.get(id), r.projectId(), spaces)).toList();
        if (scope != null && valid.stream().noneMatch(scope::contains)) return;
        String description = p.path("description").asText(""); if (description.isBlank()) description = p.path("name").asText("");
        String normalized = InspectionProblemKeywordClassifier.normalize(description);
        if (!normalized.contains(InspectionProblemKeywordClassifier.normalize(f.getKeyword()))) return;
        Set<String> hits = classifier.match(description); if (!f.getKeywordKey().isEmpty() && !hits.contains(f.getKeywordKey())) return;
        a.total++; if (linked) a.linked++; if (found == null) a.unknownFinders++;
        if (normalized.isEmpty()) a.emptyText++; if (hits.isEmpty()) a.unmatched++;
        a.attachments += p.path("attachments").size();
        ArrayNode files = safeFiles(p.path("attachments"), a), photos = safeFiles(item.path("photos"), a);
        String projectName = projectNames.getOrDefault(r.projectId(), "项目#" + r.projectId());
        String foundName = found == null ? "未记录发现人" : personName(names.get(found), p.path("foundByName").asText(), "用户#" + found);
        add(a.projects, r.projectId().toString(), r.projectId(), r.projectId(), projectName);
        add(a.finders, found == null ? "unknown" : found.toString(), found, null, foundName);
        a.trend.merge(bucket(r.date(), f.getGranularity()), 1L, Long::sum);
        for (var rule : classifier.rules()) if (hits.contains(rule.key())) add(a.keywords, rule.key(), null, null, rule.label());
        Set<Long> targets = new TreeSet<>();
        for (Long id : valid) if (scope == null || scope.contains(id)) for (Long ancestor : pathIds(spaces.get(id).path())) {
            SpaceRow node = spaces.get(ancestor); if (f.getSpaceLevel().equals(node.type())) targets.add(ancestor);
        }
        if (valid.size() < locations.size()) increment(a.warnings, "invalidLocation");
        if (!linked) increment(a.unknownSpaces, "unlinked");
        else if (targets.isEmpty()) increment(a.unknownSpaces, valid.isEmpty() ? "unresolved" : "unspecified");
        for (Long id : targets) add(a.spaces, id.toString(), id, r.projectId(), spaceName(spaces.get(id), spaces, projectName));
        if (sink != null || offset >= 0 && a.total > offset && a.rows.size() < size) {
            ArrayNode snapshots = mapper.createArrayNode();
            for (Long id : locations) {
                String path = "历史位置不可解析";
                if (valid.contains(id)) {
                    path = "位置 #" + id;
                    for (JsonNode s : item.path("spaceSnapshots")) if (s.path("spaceId").asLong() == id) { path = s.path("path").asText(); break; }
                }
                snapshots.addObject().put("spaceId", id).put("path", path);
            }
            String itemId = item.path("id").asText(), problemId = p.path("id").asText();
            Problem row = new Problem(r.id(), r.code(), r.date(), r.projectId(), projectName, r.inspectorId(),
                    personName(names.get(r.inspectorId()), "", r.inspectorId() == null ? "未记录巡检人" : "用户#" + r.inspectorId()), r.status(), itemId, item.path("content").asText(), item.path("result").asText(),
                    problemId, description, p.path("type").asText(""), found, foundName, locations, snapshots, files,
                    photos, p.path("attachments").size(), NO_STATE,
                    "daily-inspection.html?id=" + r.id() + "&readonly=true&itemId=" + itemId + "&problemId=" + problemId);
            if (sink != null) sink.accept(row); else a.rows.add(row);
        }
    }

    /** 历史文件只输出展示字段和受控上传标识，不回传未知属性、磁盘路径或旧签名。 */
    private ArrayNode safeFiles(JsonNode source, Acc a) {
        ArrayNode result = mapper.createArrayNode();
        for (JsonNode file : source) {
            String name = file.path("name").asText("").replace('\\', '/');
            ObjectNode row = result.addObject().put("name", name.substring(name.lastIndexOf('/') + 1));
            if (file.has("size")) row.set("size", file.get("size"));
            try { row.put("url", com.supervision.common.DiaryLinkCodec.normalize(file.path("url").asText())); }
            catch (BusinessException e) {
                row.put("unavailable", true); row.put("reason", "历史附件引用不可解析");
                increment(a.warnings, "invalidAttachment");
            }
        }
        return result;
    }

    /** 同筛选引擎生成完整导出；发送响应前完成体积校验，避免半个下载文件。 */
    public Export export(Filter f, String scope) {
        permissions.require(PagePermissionService.INSPECTION_STATISTICS);
        if (!Set.of("summary", "details").contains(scope)) throw new BusinessException(400, "导出范围无效");
        Csv csv = new Csv(); Acc a;
        if ("details".equals(scope)) {
            csv.row("巡检日期", "项目", "巡检编号", "检查项ID", "检查内容", "问题ID", "问题说明", "发现人", "位置快照", "问题附件数", "附件文件名", "整改状态", "来源相对链接");
            a = scan(f, -1, 0, p -> csv.row(p.inspectionDate(), p.projectName(), p.inspectionCode(), p.checkItemId(), p.checkContent(), p.problemId(), p.description(),
                    p.foundByName(), join(p.spaceSnapshots(), "path"), p.attachmentCount(), join(p.attachments(), "name"), p.rectificationStatus(), p.sourceUrl()));
        } else {
            csv.row("维度", "分组ID", "分组名称", "时间桶", "问题数", "占比", "说明");
            a = scan(f, -1, 0, null); Overview v = view(a);
            csv.row("总计", "", "问题总数", "", a.total, "", "按巡检记录＋问题ID计数");
            csv.row("指标", "", "涉及巡检数", "", a.records, "", "单位：条巡检");
            csv.row("指标", "", "涉及项目数", "", a.projects.size(), "", "单位：个项目");
            csv.row("指标", "", "已记录发现人数", "", v.summary().knownFinderCount(), "", "单位：人；不含未记录发现人");
            csv.row("指标", "", "问题附件数", "", a.attachments, "", "不含检查项照片");
            for (Trend t : v.trend()) csv.row("趋势", "", "问题数", t.bucket(), t.problemCount(), "", t.from() + " 至 " + t.to());
            exportGroups(csv, "项目", a.projects, a.total, ""); exportGroups(csv, "空间", a.spaces, a.total, "多位置可重复归组，不可加总");
            exportGroups(csv, "发现人", a.finders, a.total, ""); exportGroups(csv, "关键词", a.keywords, a.total, "词语提及，一问题可命中多词");
            csv.row("位置", "", "已关联位置", "", a.linked, ratio(a.linked, a.total), "");
            for (var e : a.unknownSpaces.entrySet()) csv.row("空间质量", e.getKey(), switch (e.getKey()) { case "unlinked" -> "未关联位置"; case "unspecified" -> "未细分到目标层级"; default -> "历史位置不可解析"; }, "", e.getValue(), "", "");
            csv.row("关键词", "", "未命中", "", a.unmatched, "", "含空说明"); csv.row("关键词", "", "空说明", "", a.emptyText, "", "");
            csv.row("整改状态", "", NO_STATE, "", "", "", "未整改、已整改、整改率均不适用");
        }
        int columns = "details".equals(scope) ? 13 : 7;
        csv.note(columns, "筛选条件", filterJson(f)); csv.note(columns, "生成时间", a.time.toString());
        csv.note(columns, "关键词规则", InspectionProblemKeywordClassifier.VERSION);
        csv.note(columns, "数据质量", "空检查项记录=" + a.emptyRecords + "；告警=" + a.warnings);
        return new Export("日常巡检问题分析-" + ("details".equals(scope) ? "明细" : "汇总") + "-" + f.getFrom() + "至" + f.getTo()
                + "-" + a.time.format(DateTimeFormatter.ofPattern("yyyyMMddHHmmss")) + ".csv", csv.bytes());
    }
    private String filterJson(Filter f) {
        try { return mapper.writeValueAsString(f); } catch (Exception e) { throw new IllegalStateException("筛选条件序列化失败", e); }
    }
    private static String personName(String current, String historical, String fallback) {
        if (current != null && !current.isBlank()) return current;
        return historical != null && !historical.isBlank() ? historical : fallback;
    }
    private static String join(JsonNode rows, String field) {
        List<String> text = new ArrayList<>(); rows.forEach(n -> text.add(n.path(field).asText())); return String.join("；", text);
    }
    private static String ratio(long value, long total) { return total == 0 ? "0%" : String.format(Locale.ROOT, "%.2f%%", value * 100.0 / total); }
    private static void exportGroups(Csv csv, String dimension, Map<String, Group> values, long total, String note) {
        for (Group g : ordered(values)) csv.row(dimension, g.key(), g.name(), "", g.problemCount(), ratio(g.problemCount(), total), note);
    }
    public static String csvCell(Object value) {
        String text = value == null ? "" : value.toString();
        String trimmed = text.replaceFirst("^[\\p{Z}\\s\\uFEFF]*", "");
        if (!trimmed.isEmpty() && "=+-@".indexOf(trimmed.charAt(0)) >= 0 || !text.isEmpty() && Character.isISOControl(text.charAt(0))) text = "'" + text;
        return "\"" + text.replace("\"", "\"\"") + "\"";
    }
    private static class Csv {
        final ByteArrayOutputStream out = new ByteArrayOutputStream(); int rows;
        Csv() { out.writeBytes(new byte[]{(byte)0xEF, (byte)0xBB, (byte)0xBF}); }
        void row(Object... values) {
            // 第一行表头不占数据额度，元信息另行追加但仍受字节上限保护。
            if (rows++ > EXPORT_ROWS) throw new BusinessException(422, "导出超过10000行，请缩小筛选范围");
            write(values);
        }
        void write(Object... values) {
            String line = String.join(",", Arrays.stream(values).map(InspectionProblemStatisticsService::csvCell).toList()) + "\r\n";
            byte[] data = line.getBytes(StandardCharsets.UTF_8);
            if (out.size() + data.length > EXPORT_BYTES) throw new BusinessException(422, "导出超过16MiB，请缩小筛选范围");
            out.writeBytes(data);
        }
        void note(int columns, String label, String text) {
            Object[] row = new Object[columns]; row[0] = "# " + label; row[columns - 1] = text; write(row);
        }
        byte[] bytes() { return out.toByteArray(); }
    }
}
