package com.supervision.entity;

import jakarta.persistence.*;
import lombok.Getter;
import lombok.Setter;
import java.math.BigDecimal;

/** 物理空间树；路径只存稳定 ID，名称变动不影响关联。 */
@Getter
@Setter
@Entity
@Table(name = "biz_project_space", uniqueConstraints = @UniqueConstraint(name = "uk_space_code", columnNames = {"project_id", "scope_key", "normalized_code"}),
        indexes = {@Index(name = "idx_space_parent", columnList = "project_id,parent_id,status"), @Index(name = "idx_space_path", columnList = "project_id,id_path")})
public class ProjectSpace extends BaseEntity {
    @Column(name = "project_id", nullable = false) private Long projectId;
    @Column(name = "parent_id") private Long parentId;
    @Column(name = "node_type", nullable = false, length = 16) private String nodeType;
    @Column(name = "scope_key", nullable = false, length = 64) private String scopeKey;
    @Column(nullable = false, length = 64) private String code;
    @Column(name = "normalized_code", nullable = false, length = 64) private String normalizedCode;
    @Column(nullable = false, length = 100) private String name;
    @Column(name = "id_path", nullable = false, length = 100) private String idPath = "/";
    @Column(name = "space_use", length = 100) private String spaceUse;
    @Column(precision = 14, scale = 2) private BigDecimal area;
    @Column(length = 1000) private String description;
    @Column(name = "sort_order", nullable = false) private int sortOrder;
    @Column(nullable = false, length = 16) private String status = "active";
    @Column(name = "ever_referenced", nullable = false) private boolean everReferenced;
    @Version @Column(name = "lock_version", nullable = false) private Long lockVersion = 0L;
}
