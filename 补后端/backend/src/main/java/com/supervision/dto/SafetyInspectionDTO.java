package com.supervision.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import lombok.Data;

import java.time.LocalDateTime;
import java.util.List;

@Data
public class SafetyInspectionDTO {

    @NotBlank(message = "请填写巡检名称")
    @Size(max = 100, message = "巡检名称不能超过100字")
    private String title;

    @NotNull(message = "请选择安责险项目")
    private Long projectId;

    @NotBlank(message = "请选择巡检分类")
    @Size(max = 30, message = "巡检分类无效")
    private String categoryCode;

    @NotNull(message = "请选择巡检时间")
    private LocalDateTime inspectionTime;

    @Size(max = 200, message = "巡检地点不能超过200字")
    private String location;

    @NotBlank(message = "请填写巡检人")
    @Size(max = 50, message = "巡检人不能超过50字")
    private String inspector;

    @Size(max = 1000, message = "总体说明不能超过1000字")
    private String remark;

    @NotNull(message = "请先拍摄现场照片")
    @Valid
    private StartEvidence startEvidence;

    @NotNull(message = "请填写检查答案")
    @Valid
    private List<Answer> answers;

    @NotNull(message = "请完成检查人签字确认")
    @Valid
    private Signature inspectorSignature;

    @Data
    public static class UpdateAnswersRequest {
        @NotEmpty(message = "请提交检查项答案")
        @Valid
        private List<Answer> answers;
    }

    @Data
    public static class Answer {
        @NotBlank(message = "检查项编号不能为空")
        @Size(max = 50, message = "检查项编号无效")
        private String questionId;

        private String answer;

        @Size(max = 500, message = "单项说明不能超过500字")
        private String note;

        @Valid
        private EvidencePhoto photo;
    }

    @Data
    public static class Signature {
        @NotBlank(message = "签字图片地址不能为空")
        @Size(max = 500, message = "签字图片地址无效")
        private String url;

        @NotBlank(message = "签字图片名称不能为空")
        @Size(max = 255, message = "签字图片名称不能超过255字")
        private String name;

        @NotNull(message = "签字图片大小无效")
        private Long size;
    }

    @Data
    public static class CustomerSignatureRequest {
        @NotBlank(message = "请填写企业/项目名称")
        @Size(max = 200, message = "企业/项目名称不能超过200字")
        private String customerName;

        @NotNull(message = "请完成客户签字确认")
        @Valid
        private Signature signature;
    }

    @Data
    public static class EvidencePhoto {
        @NotBlank(message = "照片地址不能为空")
        @Size(max = 500, message = "照片地址无效")
        private String url;

        @NotBlank(message = "照片名称不能为空")
        @Size(max = 255, message = "照片名称不能超过255字")
        private String name;

        @NotNull(message = "照片大小无效")
        private Long size;
    }

    @Data
    public static class StartEvidence {
        @NotNull(message = "请先拍摄现场照片")
        @Valid
        private EvidencePhoto photo;

        @DecimalMin(value = "-90", message = "纬度无效")
        @DecimalMax(value = "90", message = "纬度无效")
        private Double latitude;

        @DecimalMin(value = "-180", message = "经度无效")
        @DecimalMax(value = "180", message = "经度无效")
        private Double longitude;

        @DecimalMin(value = "0", message = "定位精度无效")
        private Double accuracy;

        private LocalDateTime capturedAt;
    }
}
