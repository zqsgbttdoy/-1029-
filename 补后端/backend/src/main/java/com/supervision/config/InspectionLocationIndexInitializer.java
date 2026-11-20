package com.supervision.config;

import com.supervision.service.InspectionProblemLocationService;
import jakarta.persistence.EntityManager;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.List;

/**
 * 启动时为旧 v1 巡检正文分页重建问题位置派生索引：按巡检 ID 每批 100 条，单条加锁、独立事务，
 * 使用规范化副本差量更新索引并标记空间历史引用，不重写正文、人员信息或历史事件快照。
 * v2 正文的索引由保存链路同事务维护，无需重建；重复启动差量为零，幂等。
 * 遇到坏数据直接抛错阻断启动，禁止以残缺索引进入就绪状态。
 */
@Slf4j
@Component
@Order(Ordered.LOWEST_PRECEDENCE)
@RequiredArgsConstructor
public class InspectionLocationIndexInitializer implements ApplicationRunner {
    private final EntityManager em;
    private final PlatformTransactionManager transactions;
    private final InspectionProblemLocationService problemLocations;

    @Override
    public void run(ApplicationArguments args) {
        TransactionTemplate tx = new TransactionTemplate(transactions);
        long cursor = 0;
        int rebuilt = 0;
        while (true) {
            final long after = cursor;
            List<Long> batch = tx.execute(status -> em.createQuery(
                            "select r.id from DailyInspection r where r.id > :after order by r.id", Long.class)
                    .setParameter("after", after).setMaxResults(100).getResultList());
            if (batch == null || batch.isEmpty()) break;
            for (Long id : batch) {
                try {
                    if (Boolean.TRUE.equals(tx.execute(status -> problemLocations.rebuildIfLegacy(id)))) rebuilt++;
                } catch (RuntimeException e) {
                    log.error("巡检位置索引重建失败：inspectionId={}", id, e);
                    throw new IllegalStateException("巡检位置索引重建失败（inspectionId=" + id + "），启动已中止，请核对原记录正文", e);
                }
            }
            cursor = batch.get(batch.size() - 1);
        }
        if (rebuilt > 0) log.info("巡检位置索引重建完成：迁移旧版检查明细 {} 条", rebuilt);
    }
}