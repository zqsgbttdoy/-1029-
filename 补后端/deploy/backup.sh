#!/bin/bash
# ==============================================================================
# backup.sh - 数据库与附件每日备份脚本
#
# 功能：
#   1. mysqldump 导出 supervision_db（--single-transaction 不锁表）
#   2. gzip 压缩，文件名带日期时间戳
#   3. tar 打包附件目录（APP_UPLOAD_DIR，默认 /opt/supervision/uploads）
#   4. 自动清理 30 天前的旧备份（数据库与附件同步清理）
#
# 密码安全：
#   不在命令行传递密码，而是通过 --defaults-extra-file 读取
#   /opt/supervision/backend/.backup.cnf（my.cnf 格式，务必 chmod 600），模板如下：
#   ----------------------------------------------
#   [client]
#   user=supervision_app
#   password=请替换为数据库专用账号密码
#   host=localhost
#   ----------------------------------------------
#   RDS 场景（方案 A）：host=<RDS内网地址>（如 rm-xxxx.mysql.rds.aliyuncs.com），
#   user/password 填 RDS 控制台创建的应用账号；其余步骤不变。
#   创建后执行：
#     chmod 600 /opt/supervision/backend/.backup.cnf
#     chown supervision:supervision /opt/supervision/backend/.backup.cnf
#
# 定时任务（crontab -e 添加以下行，每日凌晨 2:00 执行）：
#   0 2 * * * /bin/bash /opt/supervision/backend/backup.sh >> /opt/supervision/logs/backup.log 2>&1
# ==============================================================================
set -e

DB_NAME="supervision_db"
BACKUP_DIR="/opt/supervision/backups"
CNF_FILE="/opt/supervision/backend/.backup.cnf"
# 附件目录与应用配置 APP_UPLOAD_DIR 保持一致，可用环境变量覆盖
UPLOAD_DIR="${APP_UPLOAD_DIR:-/opt/supervision/uploads}"
KEEP_DAYS=30
TIMESTAMP=$(date +%Y%m%d_%H%M%S)
BACKUP_FILE="${BACKUP_DIR}/${DB_NAME}_${TIMESTAMP}.sql"
ATTACHMENT_FILE="${BACKUP_DIR}/uploads_${TIMESTAMP}.tar.gz"

# ---------------- 前置检查 ----------------
if [ ! -f "$CNF_FILE" ]; then
    echo "错误：找不到数据库凭据文件 ${CNF_FILE}"
    echo "请按脚本头部注释中的模板创建该文件，并 chmod 600"
    exit 1
fi

mkdir -p "$BACKUP_DIR"

# ---------------- 步骤 1：导出数据库 ----------------
echo "[1/4] 正在备份数据库 ${DB_NAME} 到 ${BACKUP_FILE} ..."
mysqldump --defaults-extra-file="$CNF_FILE" \
    --single-transaction \
    --skip-lock-tables \
    --no-tablespaces \
    --set-gtid-purged=OFF \
    --default-character-set=utf8mb4 \
    "$DB_NAME" > "$BACKUP_FILE"
echo "数据库导出完成"

# ---------------- 步骤 2：gzip 压缩 ----------------
echo "[2/4] 正在压缩备份文件 ..."
gzip -f "$BACKUP_FILE"
echo "压缩完成：${BACKUP_FILE}.gz （$(du -h "${BACKUP_FILE}.gz" | cut -f1)）"

# ---------------- 步骤 3：打包附件实体 ----------------
# 数据库只存附件 URL，物理文件必须同步备份，否则恢复后附件全部丢失
if [ -d "$UPLOAD_DIR" ]; then
    echo "[3/4] 正在打包附件目录 ${UPLOAD_DIR} ..."
    tar -czf "$ATTACHMENT_FILE" -C "$(dirname "$UPLOAD_DIR")" "$(basename "$UPLOAD_DIR")"
    echo "附件备份完成：${ATTACHMENT_FILE} （$(du -h "$ATTACHMENT_FILE" | cut -f1)）"
else
    echo "错误：附件目录 ${UPLOAD_DIR} 不存在，拒绝生成不完整的备份" >&2
    exit 1
fi

# ---------------- 步骤 4：清理 30 天前旧备份 ----------------
echo "[4/4] 正在清理 ${KEEP_DAYS} 天前的旧备份 ..."
find "$BACKUP_DIR" -name "${DB_NAME}_*.sql.gz" -type f -mtime +"$KEEP_DAYS" -print -delete
find "$BACKUP_DIR" -name "uploads_*.tar.gz" -type f -mtime +"$KEEP_DAYS" -print -delete
echo "清理完成"

echo "=============================================="
echo "  备份成功：${BACKUP_FILE}.gz"
echo "  附件备份：${ATTACHMENT_FILE}"
echo "  当前备份目录占用：$(du -sh "$BACKUP_DIR" | cut -f1)"
echo "=============================================="
