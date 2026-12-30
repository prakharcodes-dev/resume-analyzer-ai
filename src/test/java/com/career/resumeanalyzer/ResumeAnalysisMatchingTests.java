package com.career.resumeanalyzer;

import com.career.resumeanalyzer.model.UploadedResume;
import com.career.resumeanalyzer.service.ResumeAnalysisService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ResumeAnalysisMatchingTests {
    private final ResumeAnalysisService analysisService = new ResumeAnalysisService();
    private final ObjectMapper objectMapper = new ObjectMapper();
    private final String jobDescription = "Machine Learning Engineer. Build Python machine learning models and production data pipelines. "
            + "Deploy model services with Docker. Bachelor degree preferred.";

    @Test
    void existingRuleMatcherRanksRelevantResumeAboveIrrelevantResume() throws Exception {
        UploadedResume relevant = resume();
        UploadedResume irrelevant = resume();

        JsonNode relevantReport = objectMapper.readTree(analysisService.matchJobDescription(relevant,
                "Built Python data pipelines and machine learning models, then deployed services with Docker. Bachelor of Computer Science.",
                jobDescription));
        JsonNode irrelevantReport = objectMapper.readTree(analysisService.matchJobDescription(irrelevant,
                "Managed ledgers, reconciliations, tax filings, and monthly financial statements. Bachelor of Accounting.",
                jobDescription));

        assertEquals(100, relevantReport.get("resumeMatchPercentage").asInt());
        assertEquals(50, irrelevantReport.get("resumeMatchPercentage").asInt());
        assertTrue(relevantReport.get("resumeMatchPercentage").asInt()
                > irrelevantReport.get("resumeMatchPercentage").asInt());
    }

    private UploadedResume resume() {
        UploadedResume resume = new UploadedResume();
        resume.setParsedContent("{\"skills\":[]}");
        return resume;
    }
}
