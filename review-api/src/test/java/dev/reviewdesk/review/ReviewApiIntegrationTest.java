package dev.reviewdesk.review;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * Runs the API against a real MySQL (Testcontainers) and tries to break the review rules:
 * stale writes, rewritten history, repeated requests, and reading across tenants.
 */
@Import(TestcontainersConfiguration.class)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {"server.address=127.0.0.1", "review.service-token=test-service-token", "review.demo-reset-enabled=true"})
class ReviewApiIntegrationTest {

    static final String A = "demo-analyst-a";
    static final String B = "demo-analyst-b";
    static final String SERVICE = "test-service-token";
    static final String TRANSIT = "lark-transit";

    @LocalServerPort int port;
    @Autowired JdbcTemplate jdbc;
    final HttpClient http = HttpClient.newHttpClient();
    final JsonMapper json = JsonMapper.builder().build();
    int keySeq = 0;

    record Res(int status, JsonNode body, Map<String, List<String>> headers) {}

    Res call(String method, String path, String bearer, String serviceToken, String body, String idemKey) throws Exception {
        var b = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path))
                .header("Content-Type", "application/json")
                .method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(body));
        if (bearer != null) b.header("Authorization", "Bearer " + bearer);
        if (serviceToken != null) b.header("X-Service-Token", serviceToken);
        if (idemKey != null) b.header("Idempotency-Key", idemKey);
        HttpResponse<String> r = http.send(b.build(), HttpResponse.BodyHandlers.ofString());
        JsonNode node = r.body() == null || r.body().isBlank() ? null : json.readTree(r.body());
        return new Res(r.statusCode(), node, r.headers().map());
    }

    static String resource(String name) throws IOException {
        try (InputStream in = ReviewApiIntegrationTest.class.getResourceAsStream("/" + name)) {
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    String version(String label) throws IOException {
        for (JsonNode v : json.readTree(resource("lark-security-versions.json"))) {
            if (v.get("label").asString().equals(label)) return json.writeValueAsString(v);
        }
        throw new IllegalArgumentException(label);
    }

    JsonNode item(String token, String proposalId) throws Exception {
        for (JsonNode i : call("GET", "/api/review", token, null, null, null).body().get("items")) {
            if (i.get("proposalId").asString().equals(proposalId)) return i;
        }
        throw new AssertionError("no item " + proposalId);
    }

    Res decide(String token, String proposalId, String action, String text, int expectedVersion, String key) throws Exception {
        ObjectNode body = json.createObjectNode().put("action", action).put("expectedVersion", expectedVersion);
        if (text != null) body.put("answerText", text);
        return call("POST", "/api/proposals/" + proposalId + "/decisions", token, null, json.writeValueAsString(body), key);
    }

    String key() { return "test-key-" + (++keySeq) + "-" + System.nanoTime(); }

    @BeforeEach
    void freshData() throws Exception {
        assertThat(call("POST", "/internal/demo-reset", null, SERVICE, "{}", null).status()).isEqualTo(200);
        assertThat(call("POST", "/internal/imports", null, SERVICE, resource("review-data.json"), null).status()).isEqualTo(200);
    }

    @Test
    void approvingFromAStaleVersionIsRefusedWith409() throws Exception {
        int v = item(A, TRANSIT).get("version").asInt();
        assertThat(decide(A, TRANSIT, "ACCEPT", null, v, key()).status()).isEqualTo(201);

        Res stale = decide(A, TRANSIT, "CORRECT", "Written from an old screen", v, key());
        assertThat(stale.status()).isEqualTo(409);
        assertThat(stale.body().get("detail").get("currentVersion").asInt()).isEqualTo(v + 1);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM decisions WHERE proposal_id = ?", Integer.class, TRANSIT)).isEqualTo(1);
    }

    @Test
    void aNewSourceVersionRewritesNeitherTheProposalNorTheEarlierDecision() throws Exception {
        Res accepted = decide(A, TRANSIT, "ACCEPT", null, item(A, TRANSIT).get("version").asInt(), key());
        long decisionId = accepted.body().get("id").asLong();
        var proposalBefore = jdbc.queryForList("SELECT * FROM proposals WHERE id = ?", TRANSIT);
        var citationsBefore = jdbc.queryForList("SELECT * FROM citations WHERE proposal_id = ?", TRANSIT);
        var decisionBefore = jdbc.queryForList("SELECT * FROM decisions WHERE id = ?", decisionId);
        var basisBefore = jdbc.queryForList("SELECT * FROM decision_basis WHERE decision_id = ?", decisionId);

        Res loaded = call("POST", "/internal/source-versions", null, SERVICE, version("v3"), null);
        assertThat(loaded.status()).isEqualTo(200);
        assertThat(loaded.body().get("answersFlagged").asInt()).isEqualTo(1);

        JsonNode after = item(A, TRANSIT);
        assertThat(after.get("reviewState").asString()).isEqualTo("NEEDS_RE_REVIEW");
        assertThat(after.get("evidenceState").asString()).isEqualTo("OUTDATED");
        assertThat(after.get("citations").get(0).get("original").get("versionLabel").asString()).isEqualTo("v1");
        assertThat(after.get("citations").get(0).get("current").get("versionLabel").asString()).isEqualTo("v3");
        assertThat(after.get("history").get(0).get("id").asLong()).isEqualTo(decisionId);
        assertThat(after.get("history").get(0).get("basis").get(0).get("versionLabel").asString()).isEqualTo("v1");

        assertThat(jdbc.queryForList("SELECT * FROM proposals WHERE id = ?", TRANSIT)).isEqualTo(proposalBefore);
        assertThat(jdbc.queryForList("SELECT * FROM citations WHERE proposal_id = ?", TRANSIT)).isEqualTo(citationsBefore);
        assertThat(jdbc.queryForList("SELECT * FROM decisions WHERE id = ?", decisionId)).isEqualTo(decisionBefore);
        assertThat(jdbc.queryForList("SELECT * FROM decision_basis WHERE decision_id = ?", decisionId)).isEqualTo(basisBefore);

        // Another answer quoted from the same page, whose passage did not move, keeps its review.
        assertThat(item(A, "lark-rest").get("evidenceState").asString()).isEqualTo("CURRENT");
    }

    @Test
    void aFooterOnlyEditChangesThePageHashButFlagsNothing() throws Exception {
        decide(A, TRANSIT, "ACCEPT", null, item(A, TRANSIT).get("version").asInt(), key());
        int before = item(A, TRANSIT).get("version").asInt();

        Res loaded = call("POST", "/internal/source-versions", null, SERVICE, version("v2"), null);
        assertThat(loaded.body().get("pageHashChanged").asBoolean()).isTrue();
        assertThat(loaded.body().get("answersFlagged").asInt()).isZero();
        assertThat(loaded.body().get("passagesChanged").asInt()).isZero();

        JsonNode after = item(A, TRANSIT);
        assertThat(after.get("reviewState").asString()).isEqualTo("REVIEWED");
        assertThat(after.get("evidenceState").asString()).isEqualTo("CURRENT");
        assertThat(after.get("version").asInt()).isEqualTo(before);
    }

    @Test
    void aRepeatedRequestCreatesOneDecision() throws Exception {
        int v = item(A, TRANSIT).get("version").asInt();
        String k = key();
        Res first = decide(A, TRANSIT, "ACCEPT", null, v, k);
        Res again = decide(A, TRANSIT, "ACCEPT", null, v, k);
        assertThat(first.status()).isEqualTo(201);
        assertThat(again.status()).isEqualTo(200);
        assertThat(again.headers().get("idempotent-replay")).containsExactly("true");
        assertThat(again.body().get("id").asLong()).isEqualTo(first.body().get("id").asLong());

        // Same key sent twice at the same moment, on another question.
        int w = item(A, "lark-rest").get("version").asInt();
        String k2 = key();
        var f1 = CompletableFuture.supplyAsync(() -> unchecked(() -> decide(A, "lark-rest", "ACCEPT", null, w, k2)));
        var f2 = CompletableFuture.supplyAsync(() -> unchecked(() -> decide(A, "lark-rest", "ACCEPT", null, w, k2)));
        assertThat(List.of(f1.get().status(), f2.get().status())).containsExactlyInAnyOrder(200, 201);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM decisions WHERE idempotency_key IN (?, ?)", Integer.class, k, k2)).isEqualTo(2);
    }

    @Test
    void aKeyReusedForAnotherRequestIsRefusedAndATrueRepeatGetsTheSameAnswer() throws Exception {
        int v = item(A, TRANSIT).get("version").asInt();
        String k = key();
        Res first = decide(A, TRANSIT, "ACCEPT", null, v, k);
        assertThat(first.status()).isEqualTo(201);

        // Same key, another question: refused, and that question stays unreviewed.
        Res otherQuestion = decide(A, "lark-rest", "ACCEPT", null, item(A, "lark-rest").get("version").asInt(), k);
        assertThat(otherQuestion.status()).isEqualTo(422);
        assertThat(item(A, "lark-rest").get("reviewState").asString()).isEqualTo("NOT_REVIEWED");

        // Same key, same question, another body: refused, the first decision stands.
        Res otherBody = decide(A, TRANSIT, "CORRECT", "Written under a reused key", v, k);
        assertThat(otherBody.status()).isEqualTo(422);
        assertThat(item(A, TRANSIT).get("decision").get("action").asString()).isEqualTo("ACCEPT");

        // The true repeat answers with the decision first recorded, field for field.
        Res repeat = decide(A, TRANSIT, "ACCEPT", null, v, k);
        assertThat(repeat.status()).isEqualTo(200);
        assertThat(repeat.headers().get("idempotent-replay")).containsExactly("true");
        assertThat(repeat.body()).isEqualTo(first.body());
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM decisions WHERE idempotency_key = ?", Integer.class, k)).isEqualTo(1);

        // The same new key sent at once on two different questions: one is recorded, the other refused.
        String k2 = key();
        int w = item(A, "lark-rest").get("version").asInt();
        int x = item(A, "lark-backup").get("version").asInt();
        var f1 = CompletableFuture.supplyAsync(() -> unchecked(() -> decide(A, "lark-rest", "ACCEPT", null, w, k2)));
        var f2 = CompletableFuture.supplyAsync(() -> unchecked(() -> decide(A, "lark-backup", "CORRECT", "Ninety days", x, k2)));
        assertThat(List.of(f1.get().status(), f2.get().status())).containsExactlyInAnyOrder(201, 422);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM decisions WHERE idempotency_key = ?", Integer.class, k2)).isEqualTo(1);
    }

    @Test
    void aQualifierAddedInTheNextParagraphSendsTheAnswerBackToReview() throws Exception {
        decide(A, TRANSIT, "ACCEPT", null, item(A, TRANSIT).get("version").asInt(), key());
        Res loaded = call("POST", "/internal/source-versions", null, SERVICE, version("v5"), null);
        assertThat(loaded.status()).isEqualTo(200);
        assertThat(loaded.body().get("answersFlagged").asInt()).isEqualTo(1);
        JsonNode after = item(A, TRANSIT);
        assertThat(after.get("reviewState").asString()).isEqualTo("NEEDS_RE_REVIEW");
        assertThat(after.get("citations").get(0).get("current").get("after").asString()).contains("legacy desktop sync clients");
        assertThat(item(A, "lark-rest").get("evidenceState").asString()).isEqualTo("CURRENT");
    }

    @Test
    void anotherTenantCanNeitherReadNorChangeTheseDecisions() throws Exception {
        Res mine = decide(A, TRANSIT, "CORRECT", "Tenant A wording", item(A, TRANSIT).get("version").asInt(), key());
        long id = mine.body().get("id").asLong();

        assertThat(call("GET", "/api/decisions/" + id, B, null, null, null).status()).isEqualTo(404);
        assertThat(call("GET", "/api/decisions/" + id, A, null, null, null).status()).isEqualTo(200);

        // B names tenant A in the body; the server takes the tenant from B's token.
        String forged = "{\"action\":\"CORRECT\",\"answerText\":\"B wording\",\"expectedVersion\":0,\"tenantId\":\"tenant-a\"}";
        Res b = call("POST", "/api/proposals/" + TRANSIT + "/decisions", B, null, forged, key());
        assertThat(b.status()).isEqualTo(201);
        assertThat(jdbc.queryForObject("SELECT tenant_id FROM decisions WHERE id = ?", String.class, b.body().get("id").asLong())).isEqualTo("tenant-b");

        JsonNode aView = item(A, TRANSIT);
        assertThat(aView.get("decision").get("answerText").asString()).isEqualTo("Tenant A wording");
        assertThat(aView.get("history")).hasSize(1);
        assertThat(item(B, TRANSIT).get("history")).hasSize(1);
        assertThat(item(B, TRANSIT).get("decision").get("answerText").asString()).isEqualTo("B wording");

        assertThat(call("GET", "/api/review", null, null, null, null).status()).isEqualTo(401);
        assertThat(call("GET", "/api/review", "not-a-token", null, null, null).status()).isEqualTo(401);
    }

    @Test
    void aSentenceThatLeftThePageCannotBeAcceptedButCanBeAnswered() throws Exception {
        call("POST", "/internal/source-versions", null, SERVICE, version("v4"), null);
        JsonNode i = item(A, TRANSIT);
        assertThat(i.get("citations").get(0).get("current").get("found").asBoolean()).isFalse();
        assertThat(decide(A, TRANSIT, "ACCEPT", null, i.get("version").asInt(), key()).status()).isEqualTo(422);

        Res written = decide(A, TRANSIT, "CORRECT", "Confirmed with the vendor by email", i.get("version").asInt(), key());
        assertThat(written.status()).isEqualTo(201);
        JsonNode after = item(A, TRANSIT);
        assertThat(after.get("reviewState").asString()).isEqualTo("REVIEWED");
        assertThat(after.get("evidenceState").asString()).isEqualTo("OUTDATED");
    }

    @Test
    void onlyAFoundStatementCanBeAcceptedAsIs() throws Exception {
        JsonNode conflicting = item(A, "lark-backup");
        assertThat(decide(A, "lark-backup", "ACCEPT", null, conflicting.get("version").asInt(), key()).status()).isEqualTo(422);
        assertThat(decide(A, "lark-backup", "CORRECT", "   ", conflicting.get("version").asInt(), key()).status()).isEqualTo(422);
        assertThat(decide(A, "lark-backup", "CORRECT", "Ninety days, per the signed terms", conflicting.get("version").asInt(), null).status()).isEqualTo(400);
    }

    @Test
    void theImportRefusesAQuoteThatIsNotInItsPassage() throws Exception {
        ObjectNode data = (ObjectNode) json.readTree(resource("review-data.json"));
        ObjectNode p = (ObjectNode) data.get("proposals").get(0);
        p.put("id", "forged-1");
        ((ObjectNode) p.get("citations").get(0)).put("excerpt", "encryption of Customer Data at rest using AES-128");
        Res r = call("POST", "/internal/imports", null, SERVICE, json.writeValueAsString(data), null);
        assertThat(r.status()).isEqualTo(422);
        assertThat(r.body().get("detail").toString()).contains("forged-1");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM proposals WHERE id = 'forged-1'", Integer.class)).isZero();

        assertThat(call("POST", "/internal/source-versions", null, null, version("v2"), null).status()).isEqualTo(401);
        assertThat(call("POST", "/internal/source-versions", null, "wrong", version("v2"), null).status()).isEqualTo(401);
    }

    interface Call { Res run() throws Exception; }

    static Res unchecked(Call c) {
        try { return c.run(); } catch (Exception e) { throw new RuntimeException(e); }
    }
}
