-- 建筑详情管理增量升级：MySQL 8.0，先备份业务库，再执行本脚本，随后部署后端和两端页面。
-- 本脚本只新增四表，不改写历史项目、巡检 JSON、工程资料目录或物理文件。
-- 可重复执行；若已存在不同结构的同名表，请先核对，不可直接删表重建。
-- 权限元数据由新版 admin-full-permissions.sql 幂等补齐；生产 ddl-auto=validate 不会自动建表。
-- BEGIN PROJECT SPACE TABLES
CREATE TABLE IF NOT EXISTS biz_project_space (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    project_id BIGINT NOT NULL,
    parent_id BIGINT NULL,
    node_type VARCHAR(16) NOT NULL,
    scope_key VARCHAR(64) NOT NULL,
    code VARCHAR(64) NOT NULL,
    normalized_code VARCHAR(64) NOT NULL,
    name VARCHAR(100) NOT NULL,
    id_path VARCHAR(100) NOT NULL,
    space_use VARCHAR(100),
    area DECIMAL(14,2),
    description VARCHAR(1000),
    sort_order INT NOT NULL DEFAULT 0,
    status VARCHAR(16) NOT NULL DEFAULT 'active',
    ever_referenced BIT NOT NULL DEFAULT b'0',
    lock_version BIGINT NOT NULL DEFAULT 0,
    create_time DATETIME DEFAULT CURRENT_TIMESTAMP,
    update_time DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_space_code (project_id, scope_key, normalized_code),
    KEY idx_space_parent (project_id, parent_id, status),
    KEY idx_space_path (project_id, id_path)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS biz_space_document (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    project_id BIGINT NOT NULL,
    name VARCHAR(200) NOT NULL,
    category VARCHAR(32) NOT NULL,
    description VARCHAR(1000),
    file_path VARCHAR(500) NOT NULL,
    file_name VARCHAR(255) NOT NULL,
    file_size BIGINT NOT NULL,
    uploader_id BIGINT NOT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'active',
    request_key VARCHAR(160) NOT NULL,
    request_hash VARCHAR(64) NOT NULL,
    lock_version BIGINT NOT NULL DEFAULT 0,
    create_time DATETIME DEFAULT CURRENT_TIMESTAMP,
    update_time DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_space_doc_request (request_key),
    KEY idx_space_doc_project (project_id, status, create_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS biz_space_document_location (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    project_id BIGINT NOT NULL,
    document_id BIGINT NOT NULL,
    space_id BIGINT NOT NULL,
    path_snapshot VARCHAR(1000) NOT NULL,
    create_time DATETIME DEFAULT CURRENT_TIMESTAMP,
    update_time DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_space_doc_location (document_id, space_id),
    KEY idx_doc_location_space (project_id, space_id, document_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS biz_inspection_problem_location (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    project_id BIGINT NOT NULL,
    inspection_id BIGINT NOT NULL,
    check_item_id VARCHAR(100) NOT NULL,
    problem_id VARCHAR(100) NOT NULL,
    space_id BIGINT NOT NULL,
    problem_text VARCHAR(10000) NOT NULL,
    found_by_id BIGINT,
    create_time DATETIME DEFAULT CURRENT_TIMESTAMP,
    update_time DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_problem_location (inspection_id, problem_id, space_id),
    KEY idx_problem_location_space (project_id, space_id, inspection_id),
    KEY idx_problem_location_record (inspection_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
-- END PROJECT SPACE TABLES
