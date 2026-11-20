package com.supervision.entity;

import jakarta.persistence.*;
import lombok.Getter;
import lombok.Setter;

/** 当前问题的可重建空间索引；问题正文与历史仍由巡检持有。 */
@Getter
@Setter
@Entity
@Table(name = "biz_inspection_problem_location", uniqueConstraints = @UniqueConstraint(name = "uk_problem_location", columnNames = {"inspection_id", "problem_id", "space_id"}),
        indexes = {@Index(name = "idx_problem_location_space", columnList = "project_id,space_id,inspection_id"), @Index(name = "idx_problem_location_record", columnList = "inspection_id")})
public class InspectionProblemLocation extends BaseEntity {
    @Column(name = "project_id", nullable = false) private Long projectId;
    @Column(name = "inspection_id", nullable = false) private Long inspectionId;
    @Column(name = "check_item_id", nullable = false, length = 100) private String checkItemId;
    @Column(name = "problem_id", nullable = false, length = 100) private String problemId;
    @Column(name = "space_id", nullable = false) private Long spaceId;
    @Column(name = "problem_text", nullable = false, length = 10000) private String problemText;
    @Column(name = "found_by_id") private Long foundById;
}
