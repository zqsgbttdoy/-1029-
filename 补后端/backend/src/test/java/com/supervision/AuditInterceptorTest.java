package com.supervision;

import com.supervision.common.AuthContext;
import com.supervision.entity.OperationLog;
import com.supervision.interceptor.AuditInterceptor;
import com.supervision.service.OperationLogService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/**
 * AuditInterceptor 统一业务审计单元测试（D-TP06）。
 * 覆盖：成功写操作落审计（userId/userName 双检索键）、导出落审计、
 * 普通 GET 不落审计、失败响应不落审计、未登录不落审计、
 * 审计写入异常不影响业务、detail 不含查询串（敏感信息最小化）。
 */
@DisplayName("AuditInterceptor 统一业务审计单元测试")
class AuditInterceptorTest {

    private final OperationLogService operationLogService = mock(OperationLogService.class);
    private final AuditInterceptor interceptor = new AuditInterceptor(operationLogService);

    @AfterEach
    void tearDown() {
        AuthContext.clear();
    }

    private void login() {
        AuthContext.set(new AuthContext.CurrentUser(7L, "甲机构资料员", List.of("user")));
    }

    private MockHttpServletRequest request(String method, String uri) {
        MockHttpServletRequest request = new MockHttpServletRequest(method, uri);
        request.setContextPath("/api");
        return request;
    }

    private void complete(MockHttpServletRequest request, int status) {
        MockHttpServletResponse response = new MockHttpServletResponse();
        response.setStatus(status);
        interceptor.afterCompletion(request, response, new Object(), null);
    }

    @Test
    @DisplayName("成功写操作：落审计且 userId/userName/module/action 完整，context-path 被剥离")
    void writeOperationAudited() {
        login();
        complete(request("POST", "/api/safety-logs"), 200);
        ArgumentCaptor<OperationLog> captor = ArgumentCaptor.forClass(OperationLog.class);
        verify(operationLogService).save(captor.capture());
        OperationLog event = captor.getValue();
        assertEquals(7L, event.getUserId());
        assertEquals("甲机构资料员", event.getUserName());
        assertEquals("safety-logs", event.getModule());
        assertEquals("新增", event.getAction());
        assertTrue(event.getDetail().contains("POST /safety-logs"));
    }

    @Test
    @DisplayName("PUT/DELETE 分别记录为修改/删除")
    void updateAndDeleteActions() {
        login();
        complete(request("PUT", "/api/safety-logs/1"), 200);
        complete(request("DELETE", "/api/safety-logs/1"), 200);
        ArgumentCaptor<OperationLog> captor = ArgumentCaptor.forClass(OperationLog.class);
        verify(operationLogService, times(2)).save(captor.capture());
        assertEquals("修改", captor.getAllValues().get(0).getAction());
        assertEquals("删除", captor.getAllValues().get(1).getAction());
    }

    @Test
    @DisplayName("导出 GET 落审计，普通查询 GET 不落审计")
    void exportAuditedPlainGetNot() {
        login();
        complete(request("GET", "/api/statistics/inspection-problems/export"), 200);
        verify(operationLogService).save(argThat(e -> "导出".equals(e.getAction())));
        reset(operationLogService);
        complete(request("GET", "/api/safety-logs"), 200);
        verify(operationLogService, never()).save(any());
    }

    @Test
    @DisplayName("失败响应（403/500）与未登录请求不落审计")
    void failedOrAnonymousNotAudited() {
        login();
        complete(request("POST", "/api/safety-logs"), 403);
        complete(request("POST", "/api/safety-logs"), 500);
        AuthContext.clear();
        complete(request("POST", "/api/safety-logs"), 200);
        verify(operationLogService, never()).save(any());
    }

    @Test
    @DisplayName("审计写入异常不向业务传播")
    void auditFailureDoesNotBreakBusiness() {
        login();
        when(operationLogService.save(any())).thenThrow(new RuntimeException("db down"));
        assertDoesNotThrow(() -> complete(request("POST", "/api/safety-logs"), 200));
    }

    @Test
    @DisplayName("detail 只含方法与路径，不含查询串，避免敏感参数落审计")
    void detailExcludesQueryString() {
        login();
        MockHttpServletRequest request = request("PUT", "/api/users/2/status");
        request.setQueryString("status=inactive&token=secret");
        complete(request, 200);
        ArgumentCaptor<OperationLog> captor = ArgumentCaptor.forClass(OperationLog.class);
        verify(operationLogService).save(captor.capture());
        assertFalse(captor.getValue().getDetail().contains("secret"));
        assertFalse(captor.getValue().getDetail().contains("?"));
    }
}