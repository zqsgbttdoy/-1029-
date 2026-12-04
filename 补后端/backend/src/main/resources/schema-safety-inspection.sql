-- 安责险巡检问卷表。执行前请备份数据库。
-- 新记录关联安责险类别项目；历史答案以 JSON 快照保存，旧记录 project_id 允许为空。
CREATE TABLE IF NOT EXISTS biz_safety_inspection (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    title VARCHAR(100) NOT NULL,
    project_id BIGINT NULL,
    category_code VARCHAR(30) NOT NULL,
    category_name VARCHAR(50) NOT NULL,
    inspection_time DATETIME NOT NULL,
    location VARCHAR(200),
    inspector VARCHAR(50) NOT NULL,
    remark VARCHAR(1000),
    start_photo_url VARCHAR(500),
    start_photo_name VARCHAR(255),
    latitude DOUBLE,
    longitude DOUBLE,
    location_accuracy DOUBLE,
    location_captured_at DATETIME,
    answers_json TEXT NOT NULL,
    total_count INT NOT NULL,
    hazard_count INT NOT NULL,
    major_count INT NOT NULL,
    na_count INT NOT NULL,
    creator_id BIGINT NOT NULL,
    creator_name VARCHAR(50) NOT NULL,
    inspector_signature_url VARCHAR(500),
    inspector_signature_name VARCHAR(255),
    inspector_signed_at DATETIME,
    customer_name VARCHAR(200),
    customer_signature_url VARCHAR(500),
    customer_signature_name VARCHAR(255),
    customer_signed_at DATETIME,
    create_time DATETIME DEFAULT CURRENT_TIMESTAMP,
    update_time DATETIME DEFAULT CURRENT_TIMESTAMP,
    KEY idx_safety_inspection_category_time (category_code, inspection_time),
    KEY idx_safety_inspection_creator (creator_id),
    KEY idx_safety_inspection_project (project_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 已有问卷表补齐现场证据与签字字段；历史记录保持空值，可在详情页补签。可重复执行。
DELIMITER $$
DROP PROCEDURE IF EXISTS migrate_safety_inspection_evidence$$
CREATE PROCEDURE migrate_safety_inspection_evidence()
BEGIN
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
END$$
CALL migrate_safety_inspection_evidence()$$
DROP PROCEDURE migrate_safety_inspection_evidence$$
DELIMITER ;
