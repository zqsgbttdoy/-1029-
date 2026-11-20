package com.supervision.entity;

import jakarta.persistence.*;
import lombok.Getter;
import lombok.Setter;

@Getter
@Setter
@Entity
@Table(name = "biz_space_document", uniqueConstraints = @UniqueConstraint(name = "uk_space_doc_request", columnNames = "request_key"),
        indexes = @Index(name = "idx_space_doc_project", columnList = "project_id,status,create_time"))
public class SpaceDocument extends BaseEntity {
    @Column(name = "project_id", nullable = false) private Long projectId;
    @Column(nullable = false, length = 200) private String name;
    @Column(nullable = false, length = 32) private String category;
    @Column(length = 1000) private String description;
    @Column(name = "file_path", nullable = false, length = 500) private String filePath;
    @Column(name = "file_name", nullable = false, length = 255) private String fileName;
    @Column(name = "file_size", nullable = false) private Long fileSize;
    @Column(name = "uploader_id", nullable = false) private Long uploaderId;
    @Column(nullable = false, length = 16) private String status = "active";
    @Column(name = "request_key", nullable = false, length = 160) private String requestKey;
    @Column(name = "request_hash", nullable = false, length = 64) private String requestHash;
    @Version @Column(name = "lock_version", nullable = false) private Long lockVersion = 0L;
}
