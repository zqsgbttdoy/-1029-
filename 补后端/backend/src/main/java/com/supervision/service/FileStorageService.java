package com.supervision.service;

import com.supervision.exception.BusinessException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;
import java.nio.file.*;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.stream.Collectors;

/** 通用上传和工程资料上传共用白名单、目录与文件登记。 */
@Service
public class FileStorageService {
    /** 图片扩展名除白名单外还须通过真实解码校验，防止文本字节伪装现场照片。 */
    private static final Set<String> IMAGE_EXTENSIONS = Set.of("jpg", "jpeg", "png", "gif", "bmp");
    private static final long MAX_IMAGE_BYTES = 20L * 1024 * 1024;
    private static final long MAX_IMAGE_PIXELS = 40_000_000L;

    private final Path root;
    private final Set<String> extensions;
    private final AttachmentAccessService attachments;

    public FileStorageService(@Value("${app.upload.dir:uploads}") String dir,
            @Value("${app.upload.allowed-extensions:jpg,jpeg,png,gif,bmp,pdf,doc,docx,xls,xlsx,ppt,pptx,txt,zip,rar}") String allowed,
            AttachmentAccessService attachments) {
        this.root = Path.of(dir).toAbsolutePath().normalize();
        this.extensions = Arrays.stream(allowed.split(",")).map(s -> s.trim().toLowerCase(Locale.ROOT)).collect(Collectors.toSet());
        this.attachments = attachments;
    }

    /** 保存资料时以磁盘实际文件大小为准，不相信客户端提交的大小。 */
    public long size(String url) {
        String normalized = attachments.normalize(url);
        Path file = root.resolve(normalized.substring("/api/uploads/".length())).normalize();
        try {
            if (!file.startsWith(root) || !Files.isRegularFile(file) || !file.toRealPath().startsWith(root.toRealPath()))
                throw new BusinessException(404, "附件不存在");
            return Files.size(file);
        } catch (java.io.IOException e) { throw new BusinessException(404, "附件不存在或不可读取"); }
    }

    public Map<String, Object> upload(MultipartFile file) {
        if (file == null || file.isEmpty()) throw new BusinessException("上传文件不能为空");
        String original = file.getOriginalFilename();
        if (original == null || original.isBlank()) throw new BusinessException("文件名不能为空");
        String name = original.replace('\\', '/');
        name = name.substring(name.lastIndexOf('/') + 1);
        if (name.isBlank() || name.contains("..")) throw new BusinessException("非法的文件名: " + original);
        int dot = name.lastIndexOf('.');
        if (dot < 0 || dot == name.length() - 1) throw new BusinessException("文件缺少扩展名，无法识别文件类型");
        String ext = name.substring(dot + 1).toLowerCase(Locale.ROOT);
        if (!extensions.contains(ext)) throw new BusinessException("不支持的文件类型: " + ext);
        if (IMAGE_EXTENSIONS.contains(ext)) requireRealImage(file);
        String date = LocalDate.now().format(DateTimeFormatter.BASIC_ISO_DATE);
        String filename = UUID.randomUUID().toString().replace("-", "") + "." + ext;
        Path target = root.resolve(date).resolve(filename);
        try {
            Files.createDirectories(target.getParent());
            file.transferTo(target);
            String url = "/api/uploads/" + date + "/" + filename;
            attachments.register(url);
            return Map.of("url", url, "name", name, "size", file.getSize());
        } catch (BusinessException e) { throw e; }
        catch (Exception e) { throw new BusinessException(500, "文件上传失败，请重试"); }
    }

    /** 照片真实性：字节必须能被解码为真实图片，并限制体量与像素规模，伪造内容直接 400。 */
    private void requireRealImage(MultipartFile file) {
        if (file.getSize() > MAX_IMAGE_BYTES) throw new BusinessException(400, "照片文件过大，请压缩后上传");
        try (java.io.InputStream in = file.getInputStream()) {
            java.awt.image.BufferedImage image = javax.imageio.ImageIO.read(in);
            if (image == null) throw new BusinessException(400, "照片内容不是有效图片，请上传真实拍摄或导出的图片");
            if ((long) image.getWidth() * image.getHeight() > MAX_IMAGE_PIXELS)
                throw new BusinessException(400, "照片尺寸过大，请压缩后上传");
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            throw new BusinessException(400, "照片内容不是有效图片，请上传真实拍摄或导出的图片");
        }
    }
}
