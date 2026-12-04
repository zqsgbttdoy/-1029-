package com.supervision.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.supervision.entity.SafetyInspection;
import org.apache.poi.ss.usermodel.*;
import org.apache.poi.ss.util.CellRangeAddress;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.springframework.stereotype.Service;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.time.format.DateTimeFormatter;
import java.util.HashMap;
import java.util.Map;

/** 按附件四类工作表版式导出安责险问卷，当前分类回填快照，其余分类保留空白清单。 */
@Service
public class SafetyInspectionExcelService {

    private static final DateTimeFormatter TIME_FORMAT = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss");
    private final SafetyInspectionService inspections;
    private final ObjectMapper objectMapper;

    public SafetyInspectionExcelService(SafetyInspectionService inspections, ObjectMapper objectMapper) {
        this.inspections = inspections;
        this.objectMapper = objectMapper;
    }

    public byte[] export(SafetyInspection record) {
        try (XSSFWorkbook workbook = new XSSFWorkbook(); ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            Map<String, JsonNode> answers = answers(record);
            for (String code : new String[]{"building", "municipal", "decoration", "exhibition"}) {
                JsonNode category = inspections.template(code);
                boolean current = code.equals(record.getCategoryCode());
                createSheet(workbook, category, current ? answers : Map.of(), current ? record : null);
            }
            workbook.write(output);
            return output.toByteArray();
        } catch (IOException e) {
            throw new IllegalStateException("安责险 Excel 生成失败", e);
        }
    }

    private Map<String, JsonNode> answers(SafetyInspection record) {
        Map<String, JsonNode> result = new HashMap<>();
        try {
            for (JsonNode answer : objectMapper.readTree(record.getAnswersJson())) {
                result.put(answer.path("questionId").asText(), answer);
            }
        } catch (IOException e) {
            throw new IllegalStateException("安责险答案快照解析失败", e);
        }
        return result;
    }

    private void createSheet(XSSFWorkbook workbook, JsonNode category, Map<String, JsonNode> answers, SafetyInspection record) {
        String code = category.path("code").asText();
        String title = switch (code) {
            case "building" -> "安责险隐患排查检查清单（房屋建筑类）";
            case "municipal" -> "市政工程施工现场隐患排查清单";
            case "decoration" -> "装饰装修工程施工现场隐患排查清单";
            default -> "附件四：会展演出、酒店等人员密集行业";
        };
        Sheet sheet = workbook.createSheet(title);
        boolean exhibition = "exhibition".equals(code);
        int columns = exhibition ? 8 : 9;
        Font titleFont = workbook.createFont();
        titleFont.setFontName("宋体");
        titleFont.setFontHeightInPoints((short) 18);
        titleFont.setBold(true);
        Font normalFont = workbook.createFont();
        normalFont.setFontName("宋体");
        normalFont.setFontHeightInPoints((short) 10);
        CellStyle titleStyle = style(workbook, normalFont, true);
        titleStyle.setFont(titleFont);
        titleStyle.setAlignment(HorizontalAlignment.CENTER);
        titleStyle.setVerticalAlignment(VerticalAlignment.CENTER);
        CellStyle noteStyle = style(workbook, normalFont, true);
        noteStyle.setAlignment(HorizontalAlignment.LEFT);
        noteStyle.setWrapText(true);
        CellStyle headerStyle = style(workbook, normalFont, true);
        headerStyle.setAlignment(HorizontalAlignment.CENTER);
        CellStyle bodyStyle = style(workbook, normalFont, true);
        bodyStyle.setAlignment(HorizontalAlignment.LEFT);
        CellStyle centerStyle = style(workbook, normalFont, true);
        centerStyle.setAlignment(HorizontalAlignment.CENTER);
        CellStyle hazardStyle = style(workbook, normalFont, true);
        hazardStyle.setFillForegroundColor(IndexedColors.YELLOW.getIndex());
        hazardStyle.setFillPattern(FillPatternType.SOLID_FOREGROUND);

        Row titleRow = sheet.createRow(0);
        titleRow.setHeightInPoints(34);
        merged(sheet, titleRow, columns, title, titleStyle);
        String note = switch (code) {
            case "municipal" -> "重大隐患按《房屋市政工程生产安全重大事故隐患判定标准（2024版）》判定，在《北京市市政基础设施工程生产安全事故隐患目录（2023年度）》基础上，增加JGJ/T429-2018相关内容。";
            case "decoration" -> "重大隐患按《房屋市政工程生产安全重大事故隐患判定标准（2024版）》和《北京市房屋建筑和市政基础设施工程生产安全事故隐患判定导则》判定。";
            case "exhibition" -> "选择“否”视为存在隐患；逐项可附一张证明照片。";
            default -> "依据《安责险隐患排查检查清单（房屋建筑类）》逐项判定，选择“存在隐患”时可附证明照片。";
        };
        Row noteRow = sheet.createRow(1);
        noteRow.setHeightInPoints(42);
        merged(sheet, noteRow, columns, note, noteStyle);
        Row infoRow = sheet.createRow(2);
        String info = record == null ? "本页为其他类别空白清单；本次问卷仅回填当前巡检分类。"
                : "巡检名称：" + record.getTitle() + "　安责险项目：" + value(record.getProjectName())
                + "　巡检时间：" + record.getInspectionTime().format(TIME_FORMAT)
                + "　巡检人：" + record.getInspector() + "　地点：" + value(record.getLocation())
                + "　GPS：" + (record.getLatitude() == null ? "未定位（选填）" : record.getLatitude() + ", " + record.getLongitude()
                + "（±" + Math.round(record.getLocationAccuracy()) + "米）")
                + "　开始照片：" + value(record.getStartPhotoName()) + " " + value(record.getStartPhotoUrl());
        infoRow.setHeightInPoints(54);
        merged(sheet, infoRow, columns, info, noteStyle);

        int header = 3;
        String[] headers = exhibition
                ? new String[]{"序号", "安全生产管理违规行为", "是", "否", "不适用", "隐患等级", "现场说明", "证明照片"}
                : new String[]{"序号", "重点风险点（大类）", "重点风险点（小类）", "具体检查项目", "依据", "风险等级", "现场判定结果", "现场说明", "证明照片"};
        headerRow(sheet, header, headers, headerStyle);
        if ("decoration".equals(code)) {
            headerRow(sheet, header + 1, new String[]{"", "（大类）", "（小类）", "", "", "", "", "", ""}, headerStyle);
            header++;
        }
        sheet.createFreezePane(0, header + 1);
        int rowIndex = header + 1;
        int groupStart = rowIndex;
        String previousMajor = null;
        for (JsonNode question : category.path("questions")) {
            JsonNode answer = answers.get(question.path("id").asText());
            Row row = sheet.createRow(rowIndex++);
            row.setHeightInPoints(Math.max(34, Math.min(150, 16 * (Math.max(1, question.path("content").asText().length() / 24) + 1))));
            boolean hazard = answer != null && answer.path("hazard").asBoolean();
            CellStyle rowStyle = hazard ? hazardStyle : bodyStyle;
            int column = 0;
            cell(row, column++, Integer.toString(question.path("serial").asInt()), centerStyle);
            if (exhibition) {
                cell(row, column++, question.path("content").asText(), rowStyle);
                cell(row, column++, answer != null && "yes".equals(answer.path("answer").asText()) ? "√" : "", centerStyle);
                cell(row, column++, answer != null && "no".equals(answer.path("answer").asText()) ? "√" : "", centerStyle);
                cell(row, column++, answer != null && "na".equals(answer.path("answer").asText()) ? "√" : "", centerStyle);
                cell(row, column++, hazard ? "隐患" : "", centerStyle);
            } else {
                cell(row, column++, question.path("major").asText(), rowStyle);
                cell(row, column++, question.path("minor").asText(), rowStyle);
                cell(row, column++, question.path("content").asText(), rowStyle);
                cell(row, column++, question.path("basis").asText(), rowStyle);
                cell(row, column++, question.path("riskLevel").asText(), centerStyle);
                cell(row, column++, answer == null ? "" : answer.path("answerLabel").asText(), centerStyle);
            }
            cell(row, column++, answer == null ? "" : answer.path("note").asText(), rowStyle);
            JsonNode photo = answer == null ? null : answer.path("photo");
            cell(row, column, photo == null || photo.isNull() || photo.isMissingNode() ? "" : photo.path("name").asText() + "\n" + photo.path("url").asText(), rowStyle);
            String major = question.path("major").asText();
            if (!exhibition && previousMajor != null && !previousMajor.equals(major)) {
                if (rowIndex - 2 > groupStart) merged(sheet, groupStart, rowIndex - 2, 1, 1, bodyStyle);
                groupStart = rowIndex - 1;
            }
            previousMajor = major;
        }
        if (!exhibition && rowIndex - 1 > groupStart) merged(sheet, groupStart, rowIndex - 1, 1, 1, bodyStyle);

        int[] widths = exhibition ? new int[]{7, 58, 6, 6, 9, 12, 30, 42} : new int[]{7, 22, 22, 58, 42, 11, 15, 30, 42};
        for (int i = 0; i < widths.length; i++) sheet.setColumnWidth(i, widths[i] * 256);
        PrintSetup print = sheet.getPrintSetup();
        sheet.setFitToPage(true);
        print.setFitWidth((short) 1);
        print.setFitHeight((short) 0);
        print.setPaperSize(PrintSetup.A4_PAPERSIZE);
        print.setLandscape(true);
    }

    private CellStyle style(XSSFWorkbook workbook, Font font, boolean border) {
        CellStyle style = workbook.createCellStyle();
        style.setFont(font);
        style.setVerticalAlignment(VerticalAlignment.CENTER);
        style.setWrapText(true);
        if (border) {
            BorderStyle thin = BorderStyle.THIN;
            style.setBorderTop(thin);
            style.setBorderBottom(thin);
            style.setBorderLeft(thin);
            style.setBorderRight(thin);
        }
        return style;
    }

    private void merged(Sheet sheet, int firstRow, int lastRow, int column, int lastColumn, CellStyle style) {
        for (int r = firstRow; r <= lastRow; r++) {
            for (int c = column; c <= lastColumn; c++) {
                Row row = sheet.getRow(r);
                if (row == null) row = sheet.createRow(r);
                row.createCell(c).setCellStyle(style);
            }
        }
        if (lastRow > firstRow || lastColumn > column) sheet.addMergedRegion(new CellRangeAddress(firstRow, lastRow, column, lastColumn));
    }

    private void merged(Sheet sheet, Row row, int lastColumn, String value, CellStyle style) {
        merged(sheet, row.getRowNum(), row.getRowNum(), 0, lastColumn - 1, style);
        row.getCell(0).setCellValue(value);
    }

    private void headerRow(Sheet sheet, int index, String[] headers, CellStyle style) {
        Row row = sheet.createRow(index);
        row.setHeightInPoints(30);
        for (int i = 0; i < headers.length; i++) cell(row, i, headers[i], style);
    }

    private void cell(Row row, int column, String value, CellStyle style) {
        Cell cell = row.createCell(column);
        cell.setCellValue(value);
        cell.setCellStyle(style);
    }

    private String value(String value) {
        return value == null ? "—" : value;
    }
}
