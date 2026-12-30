package com.career.resumeanalyzer;

import com.career.resumeanalyzer.service.SemanticMatchingClient;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertEquals;

class SemanticMatchingClientTests {
    @Test
    void postsOnlyExtractedTextAndJobDescriptionToConfiguredService() throws Exception {
        AtomicReference<String> receivedBody = new AtomicReference<>();
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/match", exchange -> {
            receivedBody.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            byte[] response = "{\"status\":\"completed\",\"semantic_similarity_score\":74.0}"
                    .getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, response.length);
            exchange.getResponseBody().write(response);
            exchange.close();
        });
        server.start();
        try {
            SemanticMatchingClient client = new SemanticMatchingClient(
                    new ObjectMapper(), "http://127.0.0.1:" + server.getAddress().getPort(), "test-token", 3000, 1000);
            JsonNode response = client.match("extracted resume text", "target job description");
            assertEquals("completed", response.get("status").asText());
            JsonNode request = new ObjectMapper().readTree(receivedBody.get());
            assertEquals("extracted resume text", request.get("resume_text").asText());
            assertEquals("target job description", request.get("job_description").asText());
            assertEquals(2, request.size());
        } finally {
            server.stop(0);
        }
    }

    @Test
    void unavailableServiceReturnsStructuredErrorWithoutThrowing() {
        SemanticMatchingClient client = new SemanticMatchingClient(
                new ObjectMapper(), "http://127.0.0.1:1", "test-token", 1000, 250);
        JsonNode response = client.match("extracted resume text", "target job description");
        assertEquals("error", response.get("status").asText());
        assertEquals("AI_SERVICE_UNAVAILABLE", response.get("error").get("code").asText());
    }
}
