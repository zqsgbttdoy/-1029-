package com.supervision.interceptor;

import com.supervision.common.AuthContext;
import com.supervision.entity.OperationLog;
import com.supervision.service.OperationLogService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;

import java.util.Locale;
import java.util.Set;

/**
 * 统一业务审计拦截器（D-TP06）。
 * <p>
 * 在 afterCompletion 阶段记录成功的写操作（POST/PUT/DELETE/PATCH）与导出（GET .../export），
 * 注册顺序位于 AuthInterceptor 之后，afterCompletion 反向执行时 AuthContext 尚未清理，
 * 可取到真实操作人 userId 与 userName，保证按姓名和操作者 ID 均可检索。
 * <p>
 * 安全边界：只记录方法、路径与响应状态，不读取请求体/查询串，避免密码等敏感内容落审计；
 * 审计写入失败仅告警，绝不影响业务响应。
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class AuditInterceptor implements HandlerInterceptor {

    private static final Set<String> WRITE_METHODS = Set.of("POST", "PUT", "DELETE", "PATCH");

    private final OperationLogService operationLogService;

    @Override
    public void afterCompletion(HttpServletRequest request, HttpServletResponse response,
                                Object handler, Exception ex) {
        try {
            if (ex != null) return;
            int status = response.getStatus();
            if (status < 200 || status >= 300) return;
            AuthContext.CurrentUser user = AuthContext.get();
            if (user == null || user.userId() == null) return;
            String method = request.getMethod().toUpperCase(Locale.ROOT);
            String uri = request.getRequestURI();
            String context = request.getContextPath();
            if (context != null && !context.isEmpty() && uri.startsWith(context)) {
                uri = uri.substring(context.length());
            }
            boolean export = "GET".equals(method) && uri.contains("/export");
            if (!WRITE_METHODS.contains(method) && !export) return;
            OperationLog event = new OperationLog();
            event.setUserId(user.userId());
            event.setUserName(truncate(user.userName(), 50));
            event.setAction(truncate(action(method, export), 50));
            event.setModule(truncate(module(uri), 50));
            event.setDetail(method + " " + uri + " status=" + status);
            event.setIp(truncate(clientIp(request), 50));
            operationLogService.save(event);
        } catch (Exception e) {
            // 审计失败不影响业务，仅记录告警供运维排查
            log.warn("统一审计写入失败: {} {} - {}", request.getMethod(), request.getRequestURI(), e.getMessage());
        }
    }

    private String action(String method, boolean export) {
        if (export) return "导出";
        return switch (method) {
            case "POST" -> "新增";
            case "DELETE" -> "删除";
            default -> "修改";
        };
    }

    /** 模块取 URI 首个资源段（如 safety-logs），与请求路径一一对应，便于检索。 */
    private String module(String uri) {
        String path = uri.startsWith("/") ? uri.substring(1) : uri;
        int slash = path.indexOf('/');
        String first = slash < 0 ? path : path.substring(0, slash);
        return first.isEmpty() ? "root" : first;
    }

    private String clientIp(HttpServletRequest request) {
        String forwarded = request.getHeader("X-Forwarded-For");
        if (forwarded != null && !forwarded.isBlank()) {
            return forwarded.split(",")[0].trim();
        }
        return request.getRemoteAddr();
    }

    private String truncate(String value, int max) {
        if (value == null) return null;
        return value.length() <= max ? value : value.substring(0, max);
    }
}