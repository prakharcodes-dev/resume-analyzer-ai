package com.career.resumeanalyzer.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Map;

/** Calls the private Python inference service after Java has authorized resume access. */
@Service
public class SemanticMatchingClient {
    private final ObjectMapper objectMapper;
    private final String serviceUrl;
    private final String serviceToken;
    private final Duration requestTimeout;
    private final HttpClient httpClient;

    public SemanticMatchingClient(
            ObjectMapper objectMapper,
            @Value("${app.ai.service-url:http://127.0.0.1:8001}") String serviceUrl,
            @Value("${app.ai.service-token:local-dev-only-change-me}") String serviceToken,
            @Value("${app.ai.request-timeout-ms:30000}") long requestTimeoutMs,
            @Value("${app.ai.connect-timeout-ms:2000}") long connectTimeoutMs) {
        this.objectMapper = objectMapper;
        this.serviceUrl = serviceUrl;
        this.serviceToken = serviceToken;
        this.requestTimeout = Duration.ofMillis(Math.max(1000, requestTimeoutMs));
        this.httpClient = HttpClient.newBuilder()
                .version(HttpClient.Version.HTTP_1_1)
                .connectTimeout(Duration.ofMillis(Math.max(250, connectTimeoutMs)))
                .build();
    }

    public JsonNode match(String resumeText, String jobDescription) {
        if (resumeText == null || resumeText.isBlank() || resumeText.length() > 60000
                || jobDescription == null || jobDescription.isBlank() || jobDescription.length() > 30000) {
            return error("AI_INPUT_INVALID", "Extracted resume text or job description is empty or exceeds the semantic service limits.");
        }
        try {
            String payload = objectMapper.writeValueAsString(Map.of(
                    "resume_text", resumeText,
                    "job_description", jobDescription));
            HttpRequest request = HttpRequest.newBuilder()
                    .uri(URI.create(serviceUrl.replaceAll("/$", "") + "/v1/match"))
                    .timeout(requestTimeout)
                    .header("Content-Type", "application/json")
                    .header("X-AI-Service-Token", serviceToken)
                    .POST(HttpRequest.BodyPublishers.ofString(payload))
                    .build();
            HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                if (response.statusCode() == 422) {
                    return error("AI_SERVICE_HTTP_422", validationSummary(response.body()));
                }
                return error("AI_SERVICE_HTTP_" + response.statusCode(),
                        "Semantic matching service returned an unsuccessful response.");
            }
            JsonNode body = objectMapper.readTree(response.body());
            return body == null ? error("AI_SERVICE_INVALID_RESPONSE", "Semantic matching service returned an empty response.") : body;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return error("AI_SERVICE_INTERRUPTED", "Semantic matching was interrupted; the rule-based result is still available.");
        } catch (java.net.http.HttpTimeoutException e) {
            return error("AI_SERVICE_TIMEOUT", "Semantic matching timed out; the rule-based result is still available.");
        } catch (Exception e) {
            return error("AI_SERVICE_UNAVAILABLE", "Semantic matching is unavailable; the rule-based result is still available.");
        }
    }

    private ObjectNode error(String code, String message) {
        ObjectNode result = objectMapper.createObjectNode();
        result.put("status", "error");
        result.put("score_scale", "cosine similarity; score is not a probability");
        ObjectNode error = result.putObject("error");
        error.put("code", code);
        error.put("message", message);
        return result;
    }

    /** Extract only safe validation metadata; FastAPI error bodies can include submitted text. */
    private String validationSummary(String responseBody) {
        try {
            JsonNode details = objectMapper.readTree(responseBody).path("detail");
            if (details.isArray() && !details.isEmpty()) {
                JsonNode first = details.get(0);
                String location = first.path("loc").isArray()
                        ? String.join(".", java.util.stream.StreamSupport.stream(first.path("loc").spliterator(), false)
                                .map(JsonNode::asText).toList())
                        : "request";
                String reason = first.path("msg").asText("invalid request");
                return "Semantic matching service rejected " + location + ": " + reason + ".";
            }
        } catch (Exception ignored) {
            // Fall through to a generic message without echoing the service response.
        }
        return "Semantic matching service rejected the request (HTTP 422).";
    }
}
