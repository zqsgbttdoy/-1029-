-- 现场工作流升级：MySQL 8.0，使用具有 DDL 权限的维护账号执行。
-- 先备份数据库与上传目录、停止所有旧版写入，并在数据库副本演练。
-- mysql 客户端先 USE 正确数据库，再 SOURCE 本文件；不可用 --force 忽略错误。
-- DDL 会隐式提交，不能依靠 ROLLBACK 撤销；失败后按实际结构核对再重跑。
-- 不导入任何示例账号、不授予新的管理员权限、不推断历史审批结论。
-- 可重跑：只补缺失字段及本脚本命名的索引，不修改已有业务正文或状态。

-- 日记正文派生的引用索引；不改写历史正文，不维护累计篇数。
CREATE TABLE IF NOT EXISTS biz_diary_reference (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    project_id BIGINT NOT NULL,
    diary_id BIGINT NOT NULL,
    source_type VARCHAR(40) NOT NULL,
    source_id BIGINT NOT NULL,
    file_key VARCHAR(64) NOT NULL,
    file_url VARCHAR(500) COLLATE utf8mb4_bin NOT NULL,
    file_name VARCHAR(500) NOT NULL,
    active BIT NOT NULL DEFAULT b'1',
    inactive_reason VARCHAR(100),
    create_time DATETIME DEFAULT CURRENT_TIMESTAMP,
    update_time DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_diary_reference (diary_id, source_type, source_id, file_key),
    KEY idx_diary_reference_file (project_id, file_key, active, diary_id),
    KEY idx_diary_reference_source (source_type, source_id, active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS biz_project_member (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    project_id BIGINT NOT NULL,
    user_id BIGINT NOT NULL,
    enabled BIT NOT NULL DEFAULT b'1',
    can_review BIT NOT NULL DEFAULT b'0',
    create_time DATETIME DEFAULT CURRENT_TIMESTAMP,
    update_time DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_project_member (project_id, user_id),
    KEY idx_project_member_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS biz_uploaded_file (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    url VARCHAR(500) NOT NULL,
    owner_id BIGINT NOT NULL,
    project_id BIGINT NULL,
    create_time DATETIME DEFAULT CURRENT_TIMESTAMP,
    update_time DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_uploaded_file_url (url),
    KEY idx_uploaded_file_project (project_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS biz_field_record_event (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    record_type VARCHAR(40) NOT NULL,
    record_id BIGINT NOT NULL,
    actor_id BIGINT NOT NULL,
    actor_name VARCHAR(100),
    action VARCHAR(40) NOT NULL,
    reason VARCHAR(500),
    snapshot LONGTEXT NOT NULL,
    create_time DATETIME DEFAULT CURRENT_TIMESTAMP,
    update_time DATETIME DEFAULT CURRENT_TIMESTAMP,
    KEY idx_field_event_record (record_type, record_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

DELIMITER $$
DROP PROCEDURE IF EXISTS migrate_field_workflow$$
CREATE PROCEDURE migrate_field_workflow()
BEGIN
    DECLARE n INT DEFAULT 0;
    DECLARE t VARCHAR(64);
    DECLARE d VARCHAR(32);
    IF DATABASE() IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Select the target database first';
    END IF;
    -- 安责险巡检增加项目归属；历史独立问卷保留空项目，不推断其归属。
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='biz_safety_inspection') THEN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='biz_safety_inspection' AND column_name='project_id') THEN
            ALTER TABLE biz_safety_inspection ADD COLUMN project_id BIGINT NULL COMMENT '安责险项目ID' AFTER title;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='biz_safety_inspection' AND index_name='idx_safety_inspection_project') THEN
            ALTER TABLE biz_safety_inspection ADD INDEX idx_safety_inspection_project (project_id);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='biz_safety_inspection' AND column_name='start_photo_url') THEN
            ALTER TABLE biz_safety_inspection ADD COLUMN start_photo_url VARCHAR(500) NULL COMMENT '开始现场照片' AFTER remark;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='biz_safety_inspection' AND column_name='start_photo_name') THEN
            ALTER TABLE biz_safety_inspection ADD COLUMN start_photo_name VARCHAR(255) NULL COMMENT '开始现场照片名称' AFTER start_photo_url;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='biz_safety_inspection' AND column_name='latitude') THEN
            ALTER TABLE biz_safety_inspection ADD COLUMN latitude DOUBLE NULL COMMENT '纬度' AFTER start_photo_name;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='biz_safety_inspection' AND column_name='longitude') THEN
            ALTER TABLE biz_safety_inspection ADD COLUMN longitude DOUBLE NULL COMMENT '经度' AFTER latitude;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='biz_safety_inspection' AND column_name='location_accuracy') THEN
            ALTER TABLE biz_safety_inspection ADD COLUMN location_accuracy DOUBLE NULL COMMENT '定位精度(米)' AFTER longitude;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='biz_safety_inspection' AND column_name='location_captured_at') THEN
            ALTER TABLE biz_safety_inspection ADD COLUMN location_captured_at DATETIME NULL COMMENT '定位采集时间' AFTER location_accuracy;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='biz_safety_inspection' AND column_name='inspector_signature_url') THEN
            ALTER TABLE biz_safety_inspection ADD COLUMN inspector_signature_url VARCHAR(500) NULL COMMENT '检查人签字图片' AFTER creator_name;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='biz_safety_inspection' AND column_name='inspector_signature_name') THEN
            ALTER TABLE biz_safety_inspection ADD COLUMN inspector_signature_name VARCHAR(255) NULL COMMENT '检查人签字图片名称' AFTER inspector_signature_url;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='biz_safety_inspection' AND column_name='inspector_signed_at') THEN
            ALTER TABLE biz_safety_inspection ADD COLUMN inspector_signed_at DATETIME NULL COMMENT '检查人签字时间' AFTER inspector_signature_name;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='biz_safety_inspection' AND column_name='customer_name') THEN
            ALTER TABLE biz_safety_inspection ADD COLUMN customer_name VARCHAR(200) NULL COMMENT '客户企业/项目名称' AFTER inspector_signed_at;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='biz_safety_inspection' AND column_name='customer_signature_url') THEN
            ALTER TABLE biz_safety_inspection ADD COLUMN customer_signature_url VARCHAR(500) NULL COMMENT '客户签字图片' AFTER customer_name;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='biz_safety_inspection' AND column_name='customer_signature_name') THEN
            ALTER TABLE biz_safety_inspection ADD COLUMN customer_signature_name VARCHAR(255) NULL COMMENT '客户签字图片名称' AFTER customer_signature_url;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='biz_safety_inspection' AND column_name='customer_signed_at') THEN
            ALTER TABLE biz_safety_inspection ADD COLUMN customer_signed_at DATETIME NULL COMMENT '客户签字时间' AFTER customer_signature_name;
        END IF;
    END IF;
    -- 项目类别独立于工程类型，只补可空列，不推断或改写历史项目资料。
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='biz_project' AND column_name='category') THEN
        ALTER TABLE biz_project ADD COLUMN category VARCHAR(20) NULL COMMENT '项目类别（监理/安责险）' AFTER type;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='biz_diary_reference' AND index_name='uk_diary_reference') THEN
        ALTER TABLE biz_diary_reference ADD UNIQUE INDEX uk_diary_reference (diary_id, source_type, source_id, file_key);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='biz_diary_reference' AND index_name='idx_diary_reference_file') THEN
        ALTER TABLE biz_diary_reference ADD INDEX idx_diary_reference_file (project_id, file_key, active, diary_id);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='biz_diary_reference' AND index_name='idx_diary_reference_source') THEN
        ALTER TABLE biz_diary_reference ADD INDEX idx_diary_reference_source (source_type, source_id, active);
    END IF;
    -- 安全日志只增加版本关联与并发字段；不推断旧版本关系，也不改写历史审批信息。
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='biz_safety_log' AND column_name='source_record_id') THEN
        ALTER TABLE biz_safety_log ADD COLUMN source_record_id BIGINT NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='biz_safety_log' AND column_name='lock_version') THEN
        ALTER TABLE biz_safety_log ADD COLUMN lock_version BIGINT NOT NULL DEFAULT 0;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='biz_safety_log' AND index_name='idx_safety_source') THEN
        ALTER TABLE biz_safety_log ADD INDEX idx_safety_source (source_record_id, status);
    END IF;
    WHILE n < 4 DO
        SET t = ELT(n + 1, 'biz_supervision_diary', 'biz_supervision_log', 'biz_daily_inspection', 'biz_sideline_inspection');
        SET d = ELT(n + 1, 'diary_date', 'log_date', 'inspection_date', 'inspection_date');
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name=t AND column_name='lock_version') THEN
            SET @ddl = CONCAT('ALTER TABLE ', t, ' ADD COLUMN lock_version BIGINT NOT NULL DEFAULT 0');
            PREPARE s FROM @ddl; EXECUTE s; DEALLOCATE PREPARE s;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name=t AND column_name='request_key') THEN
            SET @ddl = CONCAT('ALTER TABLE ', t, ' ADD COLUMN request_key VARCHAR(64) NULL');
            PREPARE s FROM @ddl; EXECUTE s; DEALLOCATE PREPARE s;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name=t AND column_name='request_hash') THEN
            SET @ddl = CONCAT('ALTER TABLE ', t, ' ADD COLUMN request_hash VARCHAR(64) NULL');
            PREPARE s FROM @ddl; EXECUTE s; DEALLOCATE PREPARE s;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name=t AND column_name='source_record_id') THEN
            SET @ddl = CONCAT('ALTER TABLE ', t, ' ADD COLUMN source_record_id BIGINT NULL');
            PREPARE s FROM @ddl; EXECUTE s; DEALLOCATE PREPARE s;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name=t AND index_name='uk_field_request') THEN
            SET @ddl = CONCAT('ALTER TABLE ', t, ' ADD UNIQUE INDEX uk_field_request (request_key)');
            PREPARE s FROM @ddl; EXECUTE s; DEALLOCATE PREPARE s;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name=t AND index_name='idx_field_source') THEN
            SET @ddl = CONCAT('ALTER TABLE ', t, ' ADD INDEX idx_field_source (source_record_id, status)');
            PREPARE s FROM @ddl; EXECUTE s; DEALLOCATE PREPARE s;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name=t AND index_name='idx_field_project_date_status') THEN
            SET @ddl = CONCAT('ALTER TABLE ', t, ' ADD INDEX idx_field_project_date_status (project_id, ', d, ', status)');
            PREPARE s FROM @ddl; EXECUTE s; DEALLOCATE PREPARE s;
        END IF;
        SET n = n + 1;
    END WHILE;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='biz_supervision_log' AND column_name='diary_sources') THEN
        ALTER TABLE biz_supervision_log ADD COLUMN diary_sources LONGTEXT NULL;
    END IF;
    -- 日志填写规范新增独立栏目，不从旧工作内容推断或拆分正文。
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='biz_supervision_log' AND column_name='construction') THEN
        ALTER TABLE biz_supervision_log ADD COLUMN construction TEXT NULL COMMENT '施工部位及形象进度';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='biz_supervision_log' AND column_name='safety_issues') THEN
        ALTER TABLE biz_supervision_log ADD COLUMN safety_issues TEXT NULL COMMENT '存在的安全问题及处理结果';
    END IF;
    -- 参会人员只保存用户 ID 数组，新增可空列，不改写历史日志。
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='biz_supervision_log' AND column_name='participants') THEN
        ALTER TABLE biz_supervision_log ADD COLUMN participants TEXT NULL COMMENT '参会人员用户ID(JSON)';
    END IF;
    -- 日记填写规范新增栏目只补空列，不拆分或覆盖历史正文。
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='biz_supervision_diary' AND column_name='other_work') THEN
        ALTER TABLE biz_supervision_diary ADD COLUMN other_work TEXT NULL COMMENT '其他工作';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='biz_supervision_diary' AND column_name='new_issues') THEN
        ALTER TABLE biz_supervision_diary ADD COLUMN new_issues TEXT NULL COMMENT '工作中的新问题';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='biz_supervision_diary' AND column_name='material_inspection') THEN
        ALTER TABLE biz_supervision_diary ADD COLUMN material_inspection TEXT NULL COMMENT '材料进场检查';
    END IF;
    -- 直传资料与日记的实时绑定由专用服务维护，不回填旧正文引用。
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='biz_supervision_diary' AND column_name='related_attachment_ids') THEN
        ALTER TABLE biz_supervision_diary ADD COLUMN related_attachment_ids TEXT NULL COMMENT '关联直传资料ID(JSON)';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='biz_project_document' AND column_name='diary_id') THEN
        ALTER TABLE biz_project_document ADD COLUMN diary_id BIGINT NULL COMMENT '关联监理日记ID';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='biz_project_document' AND index_name='idx_biz_project_document_diary_id') THEN
        ALTER TABLE biz_project_document ADD INDEX idx_biz_project_document_diary_id (diary_id);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='biz_project_document' AND index_name='idx_biz_project_document_diary_day') THEN
        ALTER TABLE biz_project_document ADD INDEX idx_biz_project_document_diary_day (project_id, upload_date, diary_id);
    END IF;
    -- 巡视只增加可空列，原正文、人员和历史检查结论保持不变。
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='biz_daily_inspection' AND column_name='start_time') THEN
        ALTER TABLE biz_daily_inspection ADD COLUMN start_time DATETIME NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='biz_daily_inspection' AND column_name='end_time') THEN
        ALTER TABLE biz_daily_inspection ADD COLUMN end_time DATETIME NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='biz_daily_inspection' AND column_name='worker_count') THEN
        ALTER TABLE biz_daily_inspection ADD COLUMN worker_count INT NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='biz_daily_inspection' AND column_name='manage_count') THEN
        ALTER TABLE biz_daily_inspection ADD COLUMN manage_count INT NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='biz_daily_inspection' AND column_name='checklist') THEN
        ALTER TABLE biz_daily_inspection ADD COLUMN checklist LONGTEXT NULL;
    END IF;
END$$
CALL migrate_field_workflow()$$
DROP PROCEDURE migrate_field_workflow$$
DELIMITER ;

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

-- 只初始化缺失的业务版本；旧请求没有幂等凭据，不伪造 request_key。
UPDATE biz_supervision_diary SET version=1 WHERE version IS NULL;
UPDATE biz_supervision_log SET version=1 WHERE version IS NULL;

-- 上线前人工核对输出：pending 兼容为待审核；recorded/fixed 仅存量只读。
-- active、NULL 或其他未知状态不能擅自映射为已通过，应由业务负责人核对后单独迁移。
SELECT 'diary' AS kind, status, COUNT(*) AS total FROM biz_supervision_diary GROUP BY status
UNION ALL SELECT 'log', status, COUNT(*) FROM biz_supervision_log GROUP BY status
UNION ALL SELECT 'daily', status, COUNT(*) FROM biz_daily_inspection GROUP BY status
UNION ALL SELECT 'sideline', status, COUNT(*) FROM biz_sideline_inspection GROUP BY status;

-- 检查四类记录的作者和项目缺失；有结果时先核对历史归属再开放使用。
SELECT 'diary' AS kind, id, project_id, author_id AS actor_id FROM biz_supervision_diary WHERE author_id IS NULL OR project_id IS NULL
UNION ALL SELECT 'log', id, project_id, author_id FROM biz_supervision_log WHERE author_id IS NULL OR project_id IS NULL
UNION ALL SELECT 'daily', id, project_id, inspector_id FROM biz_daily_inspection WHERE inspector_id IS NULL OR project_id IS NULL
UNION ALL SELECT 'sideline', id, project_id, inspector_id FROM biz_sideline_inspection WHERE inspector_id IS NULL OR project_id IS NULL;
