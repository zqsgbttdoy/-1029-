#!/bin/bash
# ==============================================================================
# restore.sh - 数据库恢复脚本
#
# 功能：
#   将指定备份文件（支持 .sql 与 .sql.gz）恢复到 supervision_db 数据库。
#   恢复涉及 DROP/CREATE TABLE，需使用数据库高权限账号（交互式输入密码）：
#   本机自建=root；RDS（方案 A）=控制台创建的高权限账号。
#
# 使用方法：
#   bash restore.sh <备份文件路径>
# 示例（单机自建，默认 DB_HOST=localhost）：
#   bash restore.sh /opt/supervision/backups/supervision_db_20260730_020000.sql.gz
# 示例（方案 A：外置 RDS）：
#   DB_HOST=rm-xxxx.mysql.rds.aliyuncs.com DB_ADMIN_USER=<控制台高权限账号> bash restore.sh <备份文件>
#
# 环境变量：
#   DB_HOST        数据库主机，默认 localhost；RDS 场景填 RDS 内网地址
#   DB_ADMIN_USER  高权限账号，默认 root；RDS 场景填控制台高权限账号
#
# 警告：恢复操作会覆盖 supervision_db 中的现有数据，不可撤销！
#       建议恢复前先停止应用： sudo systemctl stop supervision
# ==============================================================================
# pipefail：gunzip 解压失败时管道整体失败，禁止把残缺 SQL 当作恢复成功
set -eo pipefail

DB_NAME="supervision_db"
DB_HOST="${DB_HOST:-localhost}"
DB_ADMIN_USER="${DB_ADMIN_USER:-root}"

# ---------------- 参数校验 ----------------
if [ $# -ne 1 ]; then
    echo "用法：bash restore.sh <备份文件路径（.sql 或 .sql.gz）>"
    exit 1
fi

BACKUP_FILE="$1"
if [ ! -f "$BACKUP_FILE" ]; then
    echo "错误：找不到备份文件 $BACKUP_FILE"
    exit 1
fi

case "$BACKUP_FILE" in
    *.sql.gz|*.sql) ;;
    *)
        echo "错误：仅支持 .sql 或 .sql.gz 格式的备份文件"
        exit 1
        ;;
esac

# ---------------- 二次确认 ----------------
echo "=============================================="
echo "  警告：即将把以下备份恢复到数据库 ${DB_NAME}："
echo "    ${BACKUP_FILE}"
echo "  该操作会覆盖现有数据，且不可撤销！"
echo "  建议已提前执行： sudo systemctl stop supervision"
echo "=============================================="
read -r -p "确认恢复请输入大写 YES（其他任意输入取消）: " CONFIRM
if [ "$CONFIRM" != "YES" ]; then
    echo "已取消恢复操作"
    exit 0
fi

# ---------------- 交互式读取数据库高权限账号密码（本机=root，RDS=控制台高权限账号） ----------------
read -r -s -p "请输入数据库高权限账号 ${DB_ADMIN_USER}（主机 ${DB_HOST}）的密码: " ROOT_PWD
echo ""
export MYSQL_PWD="$ROOT_PWD"

# ---------------- 执行恢复 ----------------
echo "正在恢复数据库 ${DB_NAME}（主机 ${DB_HOST}），请勿中断..."
case "$BACKUP_FILE" in
    *.sql.gz)
        gunzip -c "$BACKUP_FILE" | mysql -h "${DB_HOST:-localhost}" -u "$DB_ADMIN_USER" --default-character-set=utf8mb4 "$DB_NAME"
        ;;
    *.sql)
        mysql -h "${DB_HOST:-localhost}" -u "$DB_ADMIN_USER" --default-character-set=utf8mb4 "$DB_NAME" < "$BACKUP_FILE"
        ;;
esac

# ---------------- 校验 ----------------
TABLE_COUNT=$(mysql -h "${DB_HOST:-localhost}" -u "$DB_ADMIN_USER" -N -e "SHOW TABLES" "$DB_NAME" | wc -l)
unset MYSQL_PWD

echo "=============================================="
echo "  恢复完成！当前 ${DB_NAME} 库中共有 ${TABLE_COUNT} 张表"
echo "  若此前停止了应用，请重新启动： sudo systemctl start supervision"
echo "=============================================="
