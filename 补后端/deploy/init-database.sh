#!/bin/bash
# ==============================================================================
# init-database.sh - 数据库初始化脚本
#
# 功能：
#   1. 交互式读取 MySQL 管理账号密码与新专用账号密码（不在命令行明文出现）
#   2. 创建 supervision_db 数据库（utf8mb4）
#   3. 创建 supervision_app@localhost 专用账号，仅授权 supervision_db 库
#   4. 依次执行 schema.sql 与 schema-indexes.sql（索引脚本必须在建表后执行且只执行一次）
#   5. SHOW TABLES 计数校验（预期 31 张表，含 4 张建筑空间表与安责险巡检表 biz_safety_inspection）
#
# 使用方法：
#   bash init-database.sh <schema.sql路径> <schema-indexes.sql路径>
# 示例（单机自建，默认 DB_HOST=localhost）：
#   bash init-database.sh ./schema.sql ./schema-indexes.sql
# 示例（方案 A：外置 RDS，从 ECS 远程执行）：
#   DB_HOST=rm-xxxx.mysql.rds.aliyuncs.com DB_ADMIN_USER=<控制台高权限账号> bash init-database.sh ./schema.sql ./schema-indexes.sql
#
# 环境变量：
#   DB_HOST        数据库主机，默认 localhost；≠localhost 时视为 RDS 场景，
#                  自动跳过建库/建账号/授权（请在 RDS 控制台完成，utf8mb4）
#   DB_ADMIN_USER  管理账号，默认 root；RDS 场景填控制台创建的高权限账号
#
# RDS 注意事项：
#   • 执行 schema.sql/schema-indexes.sql 属 DDL，需使用 RDS 高权限账号（普通应用账号无 DDL 权限）
#   • admin-full-permissions.sql（admin 角色 34 条权限）不在本脚本内，需另行执行：
#     mysql -h "$DB_HOST" -u <高权限账号> -p --default-character-set=utf8mb4 supervision_db < admin-full-permissions.sql
# ==============================================================================
set -e

DB_NAME="supervision_db"
DB_USER="supervision_app"
DB_HOST="${DB_HOST:-localhost}"
DB_ADMIN_USER="${DB_ADMIN_USER:-root}"
EXPECTED_TABLES=31

# ---------------- 参数校验 ----------------
if [ $# -ne 2 ]; then
    echo "用法：bash init-database.sh <schema.sql路径> <schema-indexes.sql路径>"
    exit 1
fi

SCHEMA_SQL="$1"
INDEXES_SQL="$2"

if [ ! -f "$SCHEMA_SQL" ]; then
    echo "错误：找不到建表脚本 $SCHEMA_SQL"
    exit 1
fi
if [ ! -f "$INDEXES_SQL" ]; then
    echo "错误：找不到索引脚本 $INDEXES_SQL"
    exit 1
fi

# ---------------- 交互式读取密码（-s 不回显） ----------------
if [ "$DB_HOST" = "localhost" ]; then
    read -r -s -p "请输入 MySQL ${DB_ADMIN_USER} 密码: " ROOT_PWD
    echo ""
    read -r -s -p "请输入新建专用账号 ${DB_USER} 的密码: " APP_PWD
    echo ""
    read -r -s -p "请再次输入专用账号密码确认: " APP_PWD2
    echo ""

    if [ "$APP_PWD" != "$APP_PWD2" ]; then
        echo "错误：两次输入的专用账号密码不一致，已退出"
        exit 1
    fi
    if [ -z "$APP_PWD" ]; then
        echo "错误：专用账号密码不能为空"
        exit 1
    fi
else
    echo "检测到 DB_HOST=${DB_HOST}（非本机，RDS 场景）：使用高权限账号 ${DB_ADMIN_USER} 远程执行 DDL"
    read -r -s -p "请输入数据库高权限账号 ${DB_ADMIN_USER} 的密码: " ROOT_PWD
    echo ""
fi

# 通过环境变量传递管理账号密码，避免出现在进程命令行中
export MYSQL_PWD="$ROOT_PWD"

# 对专用账号密码中的单引号做 SQL 转义（' → ''），防止打断 IDENTIFIED BY 语句
SAFE_APP_PWD=${APP_PWD//\'/\'\'}

# ---------------- 步骤 1：创建数据库与专用账号（仅本机自建路径） ----------------
if [ "$DB_HOST" = "localhost" ]; then
    echo "[1/4] 正在创建数据库 ${DB_NAME}（utf8mb4）与专用账号 ${DB_USER}@localhost ..."
    mysql -h "$DB_HOST" -u "$DB_ADMIN_USER" <<SQL
CREATE DATABASE IF NOT EXISTS ${DB_NAME} DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS '${DB_USER}'@'localhost' IDENTIFIED BY '${SAFE_APP_PWD}';
GRANT SELECT, INSERT, UPDATE, DELETE ON ${DB_NAME}.* TO '${DB_USER}'@'localhost';
FLUSH PRIVILEGES;
SQL
    echo "数据库与专用账号创建完成（仅授权 ${DB_NAME} 库的增删改查）"
else
    echo "[1/4] RDS 场景：跳过建库/建账号/授权。请确认已在 RDS 控制台完成："
    echo "      • 创建数据库 ${DB_NAME}（字符集 utf8mb4 / 排序规则 utf8mb4_unicode_ci）"
    echo "      • 创建应用账号（授权 ${DB_NAME} 读写）与高权限账号（执行 DDL）"
    echo "      • 白名单仅添加本 ECS 内网 IP，不开公网地址"
fi

# ---------------- 步骤 2：执行建表脚本 ----------------
echo "[2/4] 正在执行建表脚本 ${SCHEMA_SQL} ..."
mysql -h "$DB_HOST" -u "$DB_ADMIN_USER" --default-character-set=utf8mb4 "$DB_NAME" < "$SCHEMA_SQL"
echo "建表脚本执行完成"

# ---------------- 步骤 3：执行索引脚本（必须在建表后，且只执行一次） ----------------
echo "[3/4] 正在执行索引脚本 ${INDEXES_SQL} ..."
echo "注意：本脚本只应执行一次，重复执行会因索引已存在而报错"
mysql -h "$DB_HOST" -u "$DB_ADMIN_USER" --default-character-set=utf8mb4 "$DB_NAME" < "$INDEXES_SQL"
echo "索引脚本执行完成"

# ---------------- 步骤 4：SHOW TABLES 计数校验 ----------------
echo "[4/4] 正在校验表数量..."
TABLE_COUNT=$(mysql -h "$DB_HOST" -u "$DB_ADMIN_USER" -N -e "SHOW TABLES" "$DB_NAME" | wc -l)
echo "当前 ${DB_NAME} 库中共有 ${TABLE_COUNT} 张表（预期 ${EXPECTED_TABLES} 张）"
mysql -h "$DB_HOST" -u "$DB_ADMIN_USER" -e "SHOW TABLES" "$DB_NAME"

# 清理环境变量中的密码
unset MYSQL_PWD

if [ "$TABLE_COUNT" -eq "$EXPECTED_TABLES" ]; then
    echo "=============================================="
    echo "  数据库初始化成功！"
    echo "  请将 ${DB_USER} 的密码填入 supervision.env 的 SPRING_DATASOURCE_PASSWORD"
    if [ "$DB_HOST" != "localhost" ]; then
        echo "  RDS 场景还需："
        echo "  • supervision.env 的 SPRING_DATASOURCE_URL 指向 RDS 内网地址（必填）"
        echo "  • 另行执行 admin-full-permissions.sql（admin 角色 34 条权限）："
        echo "    mysql -h ${DB_HOST} -u ${DB_ADMIN_USER} -p --default-character-set=utf8mb4 ${DB_NAME} < admin-full-permissions.sql"
    fi
    echo "=============================================="
else
    echo "=============================================="
    echo "  警告：表数量与预期不符（实际 ${TABLE_COUNT} / 预期 ${EXPECTED_TABLES}），请人工核查"
    echo "=============================================="
    exit 1
fi
