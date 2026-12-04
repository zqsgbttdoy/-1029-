package com.supervision.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.supervision.entity.SafetyInspection;
import com.supervision.exception.BusinessException;
import org.apache.poi.xwpf.usermodel.ParagraphAlignment;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.apache.poi.xwpf.usermodel.XWPFParagraph;
import org.apache.poi.xwpf.usermodel.XWPFRun;
import org.apache.poi.xwpf.usermodel.XWPFTable;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;

/** 按客户提供的《安责险服务告知单》版式生成可签字的 Word 文书。 */
@Service
public class SafetyInspectionNoticeExporter {

    private static final DateTimeFormatter DATE = DateTimeFormatter.ofPattern("yyyy年MM月dd日");
    private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm");
    private static final String FONT = "宋体";

    private final ObjectMapper objectMapper;
    private final Path uploadRoot;

    public SafetyInspectionNoticeExporter(ObjectMapper objectMapper,
                                          @Value("${app.upload.dir:uploads}") String uploadDir) {
        this.objectMapper = objectMapper;
        this.uploadRoot = Path.of(uploadDir).toAbsolutePath().normalize();
    }

    public byte[] export(SafetyInspection record) {
        try (XWPFDocument document = new XWPFDocument(); ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            setupPage(document);
            title(document, "安责险服务告知单");
            paragraph(document, "尊敬的 " + orDash(record.getCustomerName() == null || record.getCustomerName().isBlank()
                    ? record.getProjectName() : record.getCustomerName()) + "：", false, 0);
            paragraph(document, "贵单位投保的安全生产责任保险合同生效之后，我们将根据《中华人民共和国安全生产法（2021年修订版）》"
                    + "和《安全生产责任保险实施办法》（应急〔2025〕27号）相关规定及保险合同约定要求，为贵公司提供各项事故预防服务：", false, 0);
            paragraph(document, "※※※※※※※※※※※※※※※※※※※※※※※※※※※※※※※※※※※※※※※※※※※", false, 0);
            heading(document, "服务回执");
            paragraph(document, "企业/项目名称：" + orDash(record.getCustomerName() == null || record.getCustomerName().isBlank()
                    ? record.getProjectName() : record.getCustomerName()), false, 0);
            paragraph(document, "巡检名称：" + record.getTitle() + "　　巡检人：" + record.getInspector()
                    + "　　巡检时间：" + record.getInspectionTime().format(TIME), true, 0);
            XWPFTable table = table(document, new int[]{700, 8938});
            headerRow(table, "序号", "现场隐患描述");
            List<String> hazards = hazards(record);
            if (hazards.isEmpty()) hazards.add("本次检查未发现隐患。");
            for (int i = 0; i < hazards.size(); i++) {
                addRow(table, String.valueOf(i + 1), hazards.get(i));
            }
            paragraph(document, "建议 7日 完成以上隐患整改。", false, 0);
            paragraph(document, "服务人员姓名：" + record.getInspector(), false, 0);
            paragraph(document, "我司已知悉以上内容，将指定以下人员配合完成隐患整改工作。", false, 0);
            paragraph(document, "项目安全负责人：" + orDash(record.getCustomerName()), false, 0);
            signatureTable(document, record);
            paragraph(document, "服务日期：" + record.getInspectionTime().format(DATE), false, 0);
            paragraph(document, "本告知单根据安责险巡检记录自动生成，未发现隐患时保留检查结论。", true, 0);
            document.write(output);
            return output.toByteArray();
        } catch (IOException e) {
            throw new BusinessException(500, "服务告知单生成失败，请重试");
        }
    }

    private List<String> hazards(SafetyInspection record) {
        List<String> rows = new ArrayList<>();
        try {
            for (JsonNode answer : objectMapper.readTree(record.getAnswersJson())) {
                if (!answer.path("hazard").asBoolean()) continue;
                StringBuilder text = new StringBuilder("【").append(answer.path("major").asText()).append(" / ")
                        .append(answer.path("minor").asText()).append("】")
                        .append(answer.path("content").asText()).append("；判定结果：")
                        .append(answer.path("answerLabel").asText()).append("。");
                if (!answer.path("note").asText().isBlank()) text.append("现场说明/整改建议：").append(answer.path("note").asText()).append("。");
                rows.add(text.toString());
            }
        } catch (IOException e) {
            throw new BusinessException(500, "巡检检查结果解析失败");
        }
        return rows;
    }

    private static void setupPage(XWPFDocument document) {
        var section = document.getDocument().getBody().getSectPr();
        if (section == null) section = document.getDocument().getBody().addNewSectPr();
        var size = section.isSetPgSz() ? section.getPgSz() : section.addNewPgSz();
        size.setW(java.math.BigInteger.valueOf(11906));
        size.setH(java.math.BigInteger.valueOf(16838));
        var margin = section.isSetPgMar() ? section.getPgMar() : section.addNewPgMar();
        margin.setTop(java.math.BigInteger.valueOf(1134));
        margin.setRight(java.math.BigInteger.valueOf(1134));
        margin.setBottom(java.math.BigInteger.valueOf(1134));
        margin.setLeft(java.math.BigInteger.valueOf(1134));
        margin.setHeader(java.math.BigInteger.valueOf(720));
        margin.setFooter(java.math.BigInteger.valueOf(720));
    }

    private static void title(XWPFDocument document, String text) {
        XWPFParagraph p = document.createParagraph();
        p.setAlignment(ParagraphAlignment.CENTER);
        p.setSpacingAfter(360);
        run(p, text, 36, true);
    }

    private static void heading(XWPFDocument document, String text) {
        XWPFParagraph p = document.createParagraph();
        p.setSpacingBefore(200);
        p.setSpacingAfter(120);
        run(p, text, 28, true);
    }

    private static void paragraph(XWPFDocument document, String text, boolean small, int after) {
        XWPFParagraph p = document.createParagraph();
        p.setSpacingAfter(after);
        p.setFirstLineIndent(small ? 0 : 420);
        run(p, text, small ? 18 : 24, false);
    }

    private static void run(XWPFParagraph paragraph, String text, int size, boolean bold) {
        XWPFRun run = paragraph.createRun();
        run.setText(text);
        run.setFontFamily(FONT);
        run.setFontSize(size / 2);
        run.setBold(bold);
    }

    private static XWPFTable table(XWPFDocument document, int[] widths) {
        XWPFTable table = document.createTable(1, widths.length);
        var tblPr = table.getCTTbl().getTblPr();
        var width = tblPr.isSetTblW() ? tblPr.getTblW() : tblPr.addNewTblW();
        width.setType(org.openxmlformats.schemas.wordprocessingml.x2006.main.STTblWidth.DXA);
        width.setW(java.math.BigInteger.valueOf(9638));
        var grid = table.getCTTbl().getTblGrid();
        if (grid == null) grid = table.getCTTbl().addNewTblGrid();
        for (int i = 0; i < widths.length; i++) {
            if (i < grid.sizeOfGridColArray()) grid.getGridColArray(i).setW(java.math.BigInteger.valueOf(widths[i]));
            else grid.addNewGridCol().setW(java.math.BigInteger.valueOf(widths[i]));
        }
        return table;
    }

    private static void headerRow(XWPFTable table, String... values) {
        var row = table.getRow(0);
        var trPr = row.getCtRow().addNewTrPr();
        trPr.addNewTblHeader();
        trPr.addNewCantSplit();
        for (int i = 0; i < values.length; i++) {
            var p = row.getCell(i).getParagraphs().get(0);
            p.setAlignment(ParagraphAlignment.CENTER);
            run(p, values[i], 21, true);
        }
    }

    private static void addRow(XWPFTable table, String serial, String description) {
        var row = table.createRow();
        row.setCantSplitRow(true);
        var first = row.getCell(0).getParagraphs().get(0);
        first.setAlignment(ParagraphAlignment.CENTER);
        run(first, serial, 21, false);
        run(row.getCell(1).getParagraphs().get(0), description, 21, false);
    }

    private void signatureTable(XWPFDocument document, SafetyInspection record) {
        XWPFTable table = table(document, new int[]{4819, 4819});
        var row = table.getRow(0);
        var inspector = row.getCell(0);
        var customer = row.getCell(1);
        run(inspector.getParagraphs().get(0), "检查人（签字）：" + record.getInspector(), 21, false);
        signatureImage(document, inspector, record.getInspectorSignatureUrl(), "检查人");
        run(customer.getParagraphs().get(0), "项目安全负责人（客户签字）：", 21, false);
        signatureImage(document, customer, record.getCustomerSignatureUrl(), "客户");
        run(inspector.addParagraph(), "签字时间：" + (record.getInspectorSignedAt() == null ? "—" : record.getInspectorSignedAt().format(TIME)), 18, false);
        run(customer.addParagraph(), "签字时间：" + (record.getCustomerSignedAt() == null ? "待签字" : record.getCustomerSignedAt().format(TIME)), 18, false);
    }

    private void signatureImage(XWPFDocument document, org.apache.poi.xwpf.usermodel.XWPFTableCell cell,
                                String url, String label) {
        if (url == null || url.isBlank()) {
            run(cell.addParagraph(), "（待签字）", 18, false);
            return;
        }
        try {
            Path path = uploadRoot.resolve(url.substring("/api/uploads/".length())).normalize();
            if (!path.startsWith(uploadRoot) || !Files.isRegularFile(path)) throw new BusinessException(404, "签字图片不存在");
            var paragraph = cell.addParagraph();
            paragraph.setAlignment(ParagraphAlignment.LEFT);
            paragraph.createRun().addPicture(Files.newInputStream(path), org.apache.poi.common.usermodel.PictureType.PNG,
                    "签字", 100, 38);
        } catch (IOException | org.apache.poi.openxml4j.exceptions.InvalidFormatException e) {
            throw new BusinessException(500, label + "签字图片读取失败");
        }
    }

    private static String orDash(String value) {
        return value == null || value.isBlank() ? "________" : value;
    }
}
