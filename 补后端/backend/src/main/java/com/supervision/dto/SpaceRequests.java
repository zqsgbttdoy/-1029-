package com.supervision.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.math.BigDecimal;
import java.util.List;

public final class SpaceRequests {
    private SpaceRequests() {}
    public record Node(@NotNull Long projectId, Long parentId, @NotBlank @Pattern(regexp = "building|floor|room") String nodeType,
                       @NotBlank @Size(max = 64) String code, @Size(max = 100) String name,
                       @Size(max = 100) String spaceUse, @DecimalMin("0.00") @Digits(integer = 12, fraction = 2) BigDecimal area,
                       @Size(max = 1000) String description, Integer sortOrder, Long lockVersion) {}
    public record Batch(@NotNull Long projectId, @NotEmpty @Size(max = 500) List<@Valid Node> nodes) {}
    public record Status(@NotBlank @Pattern(regexp = "active|disabled") String status, @NotNull Long lockVersion) {}
    public record Document(@NotNull Long projectId, @NotBlank @Size(max = 200) String name,
                           @NotBlank String category, @Size(max = 1000) String description,
                           @NotBlank @Size(max = 500) String filePath, @NotBlank @Size(max = 255) String fileName,
                           @NotEmpty @Size(max = 50) List<@NotNull @Positive Long> spaceIds, Long lockVersion) {}
}
