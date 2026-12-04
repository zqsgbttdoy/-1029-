package com.supervision.entity;

import jakarta.persistence.*;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

/** 安责险巡检记录：关联安责险类别项目，历史独立问卷允许 projectId 为空。 */
@Entity
@Table(name = "biz_safety_inspection", indexes = {
        @Index(name = "idx_safety_inspection_category_time", columnList = "category_code,inspection_time"),
        @Index(name = "idx_safety_inspection_creator", columnList = "creator_id"),
        @Index(name = "idx_safety_inspection_project", columnList = "project_id")
})
@Getter
@Setter
@NoArgsConstructor
public class SafetyInspection extends BaseEntity {

    @Column(name = "title", nullable = false, length = 100)
    private String title;

    @Column(name = "project_id")
    private Long projectId;

    @Transient
    private String projectName;

    @Column(name = "category_code", nullable = false, length = 30)
    private String categoryCode;

    @Column(name = "category_name", nullable = false, length = 50)
    private String categoryName;

    @Column(name = "inspection_time", nullable = false)
    private java.time.LocalDateTime inspectionTime;

    @Column(name = "location", length = 200)
    private String location;

    @Column(name = "inspector", nullable = false, length = 50)
    private String inspector;

    @Column(name = "remark", length = 1000)
    private String remark;

    @Column(name = "start_photo_url", length = 500)
    private String startPhotoUrl;

    @Column(name = "start_photo_name", length = 255)
    private String startPhotoName;

    @Column(name = "latitude")
    private Double latitude;

    @Column(name = "longitude")
    private Double longitude;

    @Column(name = "location_accuracy")
    private Double locationAccuracy;

    @Column(name = "location_captured_at")
    private java.time.LocalDateTime locationCapturedAt;

    @Column(name = "answers_json", nullable = false, columnDefinition = "TEXT")
    private String answersJson;

    @Column(name = "total_count", nullable = false)
    private int totalCount;

    @Column(name = "hazard_count", nullable = false)
    private int hazardCount;

    @Column(name = "major_count", nullable = false)
    private int majorCount;

    @Column(name = "na_count", nullable = false)
    private int naCount;

    @Column(name = "creator_id", nullable = false)
    private Long creatorId;

    @Column(name = "creator_name", nullable = false, length = 50)
    private String creatorName;

    @Column(name = "inspector_signature_url", length = 500)
    private String inspectorSignatureUrl;

    @Column(name = "inspector_signature_name", length = 255)
    private String inspectorSignatureName;

    @Column(name = "inspector_signed_at")
    private java.time.LocalDateTime inspectorSignedAt;

    @Column(name = "customer_name", length = 200)
    private String customerName;

    @Column(name = "customer_signature_url", length = 500)
    private String customerSignatureUrl;

    @Column(name = "customer_signature_name", length = 255)
    private String customerSignatureName;

    @Column(name = "customer_signed_at")
    private java.time.LocalDateTime customerSignedAt;
}
