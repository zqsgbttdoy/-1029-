package com.supervision.repository;

import com.supervision.entity.SafetyInspection;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;

public interface SafetyInspectionRepository extends JpaRepository<SafetyInspection, Long>, JpaSpecificationExecutor<SafetyInspection> {
}
