package com.supervision.service;

import com.supervision.exception.BusinessException;
import jakarta.persistence.EntityManager;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.util.*;

/** 对显式接入的页面实时校验权限；不改变未接入页面的历史角色规则。 */
@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class PagePermissionService {
    public static final String INSPECTION_STATISTICS = "page:inspection-problem-statistics";
    public static final String SUPERVISION_LOG = "page:supervision-log";
    public static final String SUPERVISION_NOTICE = "page:supervision-notice";
    public static final String WORK_CONTACT = "page:work-contact";
    public static final String SAFETY_INSPECTION = "page:safety-inspection";
    private final EntityManager em;
    private final ProjectAccessService access;
    public Set<String> codes() {
        Long uid = access.currentUser().getId();
        if (access.isAdmin()) {
            Set<String> codes = new TreeSet<>(em.createQuery("select p.code from Permission p", String.class).getResultList());
            codes.add(INSPECTION_STATISTICS); return codes;
        }
        // Major-3：软删除（status=inactive）的角色不再贡献权限；未设状态的存量角色沿用历史规则。
        return new TreeSet<>(em.createQuery("select distinct p.code from UserRole ur, Role r, RolePermission rp, Permission p "
                + "where ur.userId=:uid and ur.roleId=r.id and rp.roleId=r.id and rp.permissionId=p.id "
                + "and (r.status is null or r.status <> 'inactive')", String.class)
                .setParameter("uid", uid).getResultList());
    }
    public void require(String code) {
        if (!codes().contains(code)) throw new BusinessException(403, "没有日常巡检问题分析访问权限");
    }

    /**
     * 写入口最小权限守卫（D01/D04 第三方契约）：已纳入角色权限体系的账号必须持有对应页面权限；
     * 管理员恒放行；未绑定任何角色的旧账号沿用历史项目成员规则，避免误伤存量正常路径。
     * 权限每次请求实时查库：清空角色权限或删除角色（软删）即时收权；绑定计数统计全部绑定（含已删角色），
     * 删除角色后账号仍属受管且有效权限为空→403。解绑全部角色会回落旧账号规则（已知边界，
     * 运维收权须用清空角色权限或删除角色两种方式）。
     */
    public void requireForManagedUser(String code, String message) {
        if (access.isAdmin()) return;
        Long uid = access.currentUser().getId();
        Long bindings = em.createQuery("select count(ur) from UserRole ur where ur.userId=:uid", Long.class)
                .setParameter("uid", uid).getSingleResult();
        if (bindings == null || bindings == 0) return;
        if (!codes().contains(code)) throw new BusinessException(403, message);
    }
}
