package com.supervision.entity;

import jakarta.persistence.*;
import lombok.Getter;
import lombok.Setter;

@Getter
@Setter
@Entity
@Table(name = "biz_space_document_location", uniqueConstraints = @UniqueConstraint(name = "uk_space_doc_location", columnNames = {"document_id", "space_id"}),
        indexes = @Index(name = "idx_doc_location_space", columnList = "project_id,space_id,document_id"))
public class SpaceDocumentLocation extends BaseEntity {
    @Column(name = "project_id", nullable = false) private Long projectId;
    @Column(name = "document_id", nullable = false) private Long documentId;
    @Column(name = "space_id", nullable = false) private Long spaceId;
    @Column(name = "path_snapshot", nullable = false, length = 1000) private String pathSnapshot;
}
