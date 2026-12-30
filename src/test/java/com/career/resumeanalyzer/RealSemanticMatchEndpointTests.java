package com.career.resumeanalyzer;

import com.career.resumeanalyzer.model.UploadedResume;
import com.career.resumeanalyzer.model.User;
import com.career.resumeanalyzer.repository.UploadedResumeRepository;
import com.career.resumeanalyzer.repository.UserRepository;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.AbstractMockHttpServletRequestBuilder;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Optional real-model test. Run only when FastAPI is connected to a local embedding model. */
@SpringBootTest(properties = {
        "spring.datasource.url=jdbc:h2:mem:real_semantic_tests;MODE=MySQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
        "spring.datasource.username=sa",
        "spring.datasource.password=",
        "spring.jpa.hibernate.ddl-auto=create-drop",
        "app.upload-dir=./target/real-semantic-test-uploads",
        "app.ai.service-url=http://127.0.0.1:8001",
        "app.ai.service-token=local-dev-only-change-me"
})
@AutoConfigureMockMvc
@EnabledIfEnvironmentVariable(named = "RUN_REAL_SEMANTIC_INTEGRATION", matches = "true")
class RealSemanticMatchEndpointTests {
    @Autowired private MockMvc mockMvc;
    @Autowired private UserRepository userRepository;
    @Autowired private UploadedResumeRepository resumeRepository;
    @Autowired private PasswordEncoder passwordEncoder;
    @Autowired private ObjectMapper objectMapper;

    @Test
    void authenticatedOwnerGetsRealSemanticResultsForExistingEvaluationPairs() throws Exception {
        User owner = new User("semantic-owner@example.com", "ROLE_USER");
        owner.setPasswordHash(passwordEncoder.encode("correct-horse-123"));
        owner = userRepository.save(owner);

        MockHttpSession session = login(owner.getEmail());
        List<String> output = new ArrayList<>();
        output.add("pair_id,job_id,human_relevance_label,rule_based_score,semantic_score,inference_ms");
        List<List<String>> rows = parseCsv(Files.readString(Path.of("evaluation/semantic-matching-template.csv")));
        List<String> header = rows.remove(0);
        int pairIdColumn = header.indexOf("pair_id");
        int jobIdColumn = header.indexOf("job_id");
        int resumeColumn = header.indexOf("resume_text");
        int jobColumn = header.indexOf("job_description");
        int labelColumn = header.indexOf("human_relevance_label");
        org.junit.jupiter.api.Assertions.assertEquals(12, rows.size(), "Expected all evaluation template pairs.");

        for (List<String> row : rows) {
            UploadedResume resume = new UploadedResume(owner, "synthetic.txt", "synthetic-only", "text/plain", 1L, "SUCCESS");
            resume.setRawText(row.get(resumeColumn));
            resume.setParsedContent("{\"skills\":[]}");
            resume = resumeRepository.save(resume);
            String requestBody = objectMapper.writeValueAsString(java.util.Map.of("jobDescription", row.get(jobColumn)));
            var result = mockMvc.perform(withCsrf(post("/api/resumes/{id}/match", resume.getId()).session(session)
                            .contentType("application/json").content(requestBody)))
                    .andExpect(status().isOk())
                    .andReturn();
            var report = objectMapper.readTree(result.getResponse().getContentAsString());
            var semantic = report.path("semanticMatch");
            org.junit.jupiter.api.Assertions.assertEquals("completed", semantic.path("status").asText(), semantic.toString());
            org.junit.jupiter.api.Assertions.assertEquals(768, semantic.path("embedding_dimensions").asInt());
            org.junit.jupiter.api.Assertions.assertTrue(report.path("resumeMatchPercentage").isNumber());
            org.junit.jupiter.api.Assertions.assertTrue(semantic.path("semantic_similarity_score").isNumber());
            output.add(String.join(",", csv(row.get(pairIdColumn)), csv(row.get(jobIdColumn)),
                    csv(row.get(labelColumn)), report.path("resumeMatchPercentage").asText(),
                    semantic.path("semantic_similarity").asText(),
                    semantic.path("processing_time_ms").asText()));
        }
        Files.writeString(Path.of("target/semantic-matching-runtime-results.csv"), String.join(System.lineSeparator(), output));
    }

    private static String csv(String value) {
        return "\"" + value.replace("\"", "\"\"") + "\"";
    }

    private static List<List<String>> parseCsv(String text) {
        List<List<String>> rows = new ArrayList<>();
        List<String> row = new ArrayList<>();
        StringBuilder field = new StringBuilder();
        boolean quoted = false;
        for (int i = 0; i < text.length(); i++) {
            char ch = text.charAt(i);
            if (ch == '"') {
                if (quoted && i + 1 < text.length() && text.charAt(i + 1) == '"') {
                    field.append('"');
                    i++;
                } else {
                    quoted = !quoted;
                }
            } else if (ch == ',' && !quoted) {
                row.add(field.toString());
                field.setLength(0);
            } else if ((ch == '\n' || ch == '\r') && !quoted) {
                if (ch == '\r' && i + 1 < text.length() && text.charAt(i + 1) == '\n') i++;
                row.add(field.toString());
                field.setLength(0);
                if (!row.stream().allMatch(String::isEmpty)) rows.add(row);
                row = new ArrayList<>();
            } else {
                field.append(ch);
            }
        }
        if (field.length() > 0 || !row.isEmpty()) {
            row.add(field.toString());
            rows.add(row);
        }
        return rows;
    }

    private MockHttpSession login(String email) throws Exception {
        return (MockHttpSession) mockMvc.perform(withCsrf(post("/api/auth/login")
                        .contentType("application/json")
                        .content("{\"email\":\"" + email + "\",\"password\":\"correct-horse-123\"}")))
                .andExpect(status().isOk()).andReturn().getRequest().getSession(false);
    }

    private <T extends AbstractMockHttpServletRequestBuilder<T>> T withCsrf(T request) throws Exception {
        var response = mockMvc.perform(get("/api/auth/csrf")).andExpect(status().isOk()).andReturn();
        var cookie = response.getResponse().getCookie("XSRF-TOKEN");
        String token = objectMapper.readTree(response.getResponse().getContentAsString()).get("token").asText();
        return request.cookie(cookie).header("X-XSRF-TOKEN", token);
    }
}
