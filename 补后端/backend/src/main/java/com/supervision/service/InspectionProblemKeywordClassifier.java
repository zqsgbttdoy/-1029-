package com.supervision.service;

import org.springframework.stereotype.Component;
import java.text.Normalizer;
import java.util.*;

/** 确定性词语提及统计，不判断否定、缺陷类型或整改语义。 */
@Component
public class InspectionProblemKeywordClassifier {
    public static final String VERSION = "inspection-keywords-v1";
    public record Rule(String key, String label, List<String> terms) {}
    private final List<Rule> rules = List.of(
        new Rule("crack", "裂缝", List.of("裂缝", "开裂")),
        new Rule("leak", "渗漏", List.of("渗漏", "漏水", "渗水")),
        new Rule("hollow", "空鼓", List.of("空鼓")),
        new Rule("surface", "蜂窝麻面", List.of("蜂窝", "麻面")),
        new Rule("rebar", "钢筋", List.of("钢筋", "露筋")),
        new Rule("formwork", "模板支撑", List.of("模板", "支模", "支撑")),
        new Rule("edge", "临边洞口", List.of("临边", "洞口")),
        new Rule("electricity", "临时用电", List.of("临电", "临时用电", "漏电保护")),
        new Rule("protection", "安全防护用品", List.of("安全帽", "安全带")),
        new Rule("civil", "文明施工", List.of("扬尘", "堆料", "文明施工")));
    public List<Rule> rules() { return rules; }
    public static String normalize(String value) {
        return Normalizer.normalize(value == null ? "" : value, Normalizer.Form.NFKC)
                .strip().replaceAll("(?U)\\s+", " ").toLowerCase(Locale.ROOT);
    }
    public Set<String> match(String text) {
        String value = normalize(text); Set<String> keys = new LinkedHashSet<>();
        for (Rule rule : rules) if (rule.terms().stream().anyMatch(value::contains)) keys.add(rule.key());
        return keys;
    }
}
