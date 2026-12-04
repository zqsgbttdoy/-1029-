#!/bin/bash
# ==============================================================================
# aliyun-init.sh - 阿里云 ECS（Ubuntu 22.04）服务器初始化脚本
#
# 功能：
#   1. 安装 OpenJDK 17、Nginx、MySQL Server（单机自建路径）
#      或 OpenJDK 17、Nginx、mysql-client（USE_RDS=1，方案 A：外置 RDS，不装本机 MySQL）
#   2. 创建 supervision 系统用户（无登录 shell）
#   3. 创建 /opt/supervision 目录结构并授权
#   4. 可选配置 2G swap（USE_RDS=1 或 ADD_SWAP=1 触发；2核2G 小内存机必做）
#
# 使用方法（root 或 sudo 执行）：
#   单机自建 MySQL（默认，2核4G 及以上）： sudo bash aliyun-init.sh
#   方案 A（2核2G ECS + 外置 RDS）：       sudo USE_RDS=1 bash aliyun-init.sh
#   单机路径也可单独加 swap：              sudo ADD_SWAP=1 bash aliyun-init.sh
#
# 注：CentOS / Alibaba Cloud Linux 的等价命令以注释形式附在每个步骤旁。
# ==============================================================================
set -e

# USE_RDS=1：方案 A（外置 RDS MySQL），只装 mysql-client，不装/不启本机 mysql-server
# ADD_SWAP=1：单机路径下也配置 2G swap（USE_RDS=1 时自动配置）
USE_RDS="${USE_RDS:-0}"
ADD_SWAP="${ADD_SWAP:-0}"

if [ "$(id -u)" -ne 0 ]; then
    echo "错误：本脚本需要 root 权限，请使用 sudo bash aliyun-init.sh 执行"
    exit 1
fi

echo "=============================================="
echo "  建筑现场管理系统 - 服务器初始化开始"
echo "=============================================="

# ------------------------------------------------------------------------------
# 步骤 1/6：更新软件包索引
# CentOS 等价命令： yum makecache
# ------------------------------------------------------------------------------
echo "[1/6] 正在更新软件包索引..."
apt-get update -y

# ------------------------------------------------------------------------------
# 步骤 2/6：安装 OpenJDK 17（仅运行时，无需 JDK 编译组件）
# CentOS 等价命令： yum install -y java-17-openjdk-headless
# ------------------------------------------------------------------------------
echo "[2/6] 正在安装 OpenJDK 17..."
apt-get install -y openjdk-17-jre-headless
java -version
echo "OpenJDK 17 安装完成"

# ------------------------------------------------------------------------------
# 步骤 3/6：安装 Nginx 与 MySQL（按 USE_RDS 分流）
#   USE_RDS=0（默认，单机自建）：nginx + mysql-server
#   USE_RDS=1（方案 A，外置 RDS）：nginx + mysql-client（仅命令行工具，不装/不启 mysql-server）
# CentOS 等价命令：
#   yum install -y nginx
#   yum install -y mysql-server   （或使用 MySQL 官方 yum 源安装 8.0；RDS 场景改装 mysql 客户端包）
#   systemctl enable --now nginx mysqld   （RDS 场景不 enable/start mysqld）
# ------------------------------------------------------------------------------
if [ "$USE_RDS" = "1" ]; then
    echo "[3/6] 方案 A（USE_RDS=1）：正在安装 Nginx 与 mysql-client（不安装本机 MySQL Server）..."
    apt-get install -y nginx mysql-client
    systemctl enable nginx
    systemctl start nginx
    echo "Nginx 安装并启动完成；mysql-client 已就绪（数据库由阿里云 RDS 提供，本机不跑 MySQL）"
else
    echo "[3/6] 正在安装 Nginx 与 MySQL Server..."
    apt-get install -y nginx mysql-server
    systemctl enable nginx
    systemctl enable mysql
    systemctl start nginx
    systemctl start mysql
    echo "Nginx 与 MySQL 安装并启动完成"
    echo "提示：首次安装 MySQL 后建议执行 mysql_secure_installation 加固（设置 root 密码、删除匿名用户等）"
fi

# ------------------------------------------------------------------------------
# 步骤 4/6：创建 supervision 系统用户（无家目录登录需求，禁止交互登录）
# CentOS 等价命令： useradd --system --shell /usr/sbin/nologin supervision
# ------------------------------------------------------------------------------
echo "[4/6] 正在创建 supervision 系统用户..."
if id supervision >/dev/null 2>&1; then
    echo "用户 supervision 已存在，跳过创建"
else
    useradd --system --no-create-home --shell /usr/sbin/nologin supervision
    echo "用户 supervision 创建完成"
fi

# ------------------------------------------------------------------------------
# 步骤 5/6：创建目录结构并授权
#   /opt/supervision/backend  后端 jar + supervision.env
#   /opt/supervision/uploads  上传文件根目录（APP_UPLOAD_DIR）
#   /opt/supervision/logs     应用日志（logs/app.log）
#   /opt/supervision/backups  数据库备份与旧 jar 备份
#   /opt/supervision/static   前端静态 HTML（由 Nginx 托管）
#   /opt/supervision/certs    SSL 证书
# CentOS 等价命令与 Ubuntu 相同（mkdir/chown/chmod 为通用命令）
# ------------------------------------------------------------------------------
echo "[5/6] 正在创建 /opt/supervision 目录结构..."
mkdir -p /opt/supervision/backend
mkdir -p /opt/supervision/uploads
mkdir -p /opt/supervision/logs
mkdir -p /opt/supervision/backups
mkdir -p /opt/supervision/static
mkdir -p /opt/supervision/certs

chown -R supervision:supervision /opt/supervision
# 证书目录收紧权限，仅属主可读写进入
chmod 700 /opt/supervision/certs
# 备份目录收紧权限（内含数据库导出）
chmod 700 /opt/supervision/backups
# 静态目录需允许 Nginx（www-data）读取
chmod 755 /opt/supervision /opt/supervision/static
# 上传目录仅后端 supervision 用户读写（Nginx 不读取）：/api/uploads/ 与 /uploads/ 一律 403 禁直出，附件仅经 /api/files/access 签名短链访问
chmod 750 /opt/supervision/uploads

echo "目录结构创建并授权完成："
ls -l /opt/supervision

# ------------------------------------------------------------------------------
# 步骤 6/6：配置 2G swap（USE_RDS=1 或 ADD_SWAP=1 时执行；2核2G 小内存机必做）
# 命令口径与《操作单-阿里云正式上线》第 5 步 ② 一致
# ------------------------------------------------------------------------------
if [ "$USE_RDS" = "1" ] || [ "$ADD_SWAP" = "1" ]; then
    echo "[6/6] 正在配置 2G swap（小内存机防 OOM 必做）..."
    if swapon --show | grep -q '/swapfile'; then
        echo "/swapfile 已启用，跳过创建"
    else
        if [ ! -f /swapfile ]; then
            fallocate -l 2G /swapfile
            chmod 600 /swapfile
            mkswap /swapfile
        fi
        # swapon 失败时校验文件格式：mkswap 中断残留的非 swap 格式文件删除重建，保证重跑幂等
        if ! swapon /swapfile; then
            if ! file /swapfile | grep -q 'swap file'; then
                echo "/swapfile 非 swap 格式（可能为 mkswap 中断残留），删除重建..."
                rm -f /swapfile
                fallocate -l 2G /swapfile
                chmod 600 /swapfile
                mkswap /swapfile
                swapon /swapfile
            else
                echo "错误：/swapfile 为 swap 格式但 swapon 失败，请手工排查（dmesg / 文件系统支持）"
                exit 1
            fi
        fi
    fi
    # fstab 持久化检查独立执行：/swapfile 已启用但 fstab 缺条目时也能补写
    if ! grep -q '^/swapfile ' /etc/fstab; then
        echo '/swapfile none swap sw 0 0' >> /etc/fstab
    fi
    echo "swap 配置完成，free -h 核验（Swap 行应显示 2.0Gi）："
    free -h
else
    echo "[6/6] 未启用 swap 步骤（如需配置请以 USE_RDS=1 或 ADD_SWAP=1 重新执行）"
fi

echo "=============================================="
echo "  初始化完成！后续步骤："
if [ "$USE_RDS" = "1" ]; then
    echo "  【方案 A：外置 RDS 分支】"
    echo "  1. 在 RDS 控制台创建数据库 supervision_db（utf8mb4）与账号（应用账号 + 高权限账号），"
    echo "     白名单只添加本 ECS 的内网 IP，不开公网地址"
    echo "  2. 从 ECS 用 mysql-client 远程执行 SQL 建表："
    echo "     DB_HOST=<RDS内网地址> DB_ADMIN_USER=<高权限账号> bash init-database.sh ./schema.sql ./schema-indexes.sql"
    echo "     （建库建账号在控制台完成，脚本自动跳过；admin-full-permissions.sql 需另行执行）"
    echo "  3. 复制 supervision.env.example 为 /opt/supervision/backend/supervision.env 并填写"
    echo "     （RDS 场景 SPRING_DATASOURCE_URL 必填，指向 RDS 内网地址）"
    echo "  4. 安装 supervision.service（按文档 sed 替换为 2G+RDS 档 JVM 与网络依赖）与 nginx-supervision.conf"
    echo "  5. 执行 deploy.sh 部署后端 jar"
else
    echo "  1. 执行 init-database.sh 初始化数据库"
    echo "  2. 复制 supervision.env.example 为 /opt/supervision/backend/supervision.env 并填写"
    echo "  3. 安装 supervision.service 与 nginx-supervision.conf"
    echo "  4. 执行 deploy.sh 部署后端 jar"
fi
echo "=============================================="
