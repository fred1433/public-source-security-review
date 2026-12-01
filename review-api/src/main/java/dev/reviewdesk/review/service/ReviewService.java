package dev.reviewdesk.review.service;

import dev.reviewdesk.review.web.CurrentUser;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.HexFormat;
import java.util.Map;
import java.util.Objects;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ReviewService {

    private final JdbcTemplate jdbc;
    private final Passages passages;
    private final Clock clock;

    public ReviewService(JdbcTemplate jdbc, Passages passages, Clock clock) {
        this.jdbc = jdbc;
        this.passages = passages;
        this.clock = clock;
    }

    record AnswerRow(long id, String evidenceState, String reviewState, Long decisionId, int version) {}
    record ProposalRow(String id, String status) {}

    /** Creates the tenant's answer row on first sight, with the evidence state the latest versions give. */
    void ensureAnswer(String tenantId, String proposalId) {
        Integer n = jdbc.queryForObject("SELECT COUNT(*) FROM answers WHERE tenant_id = ? AND proposal_id = ?", Integer.class, tenantId, proposalId);
        if (n != null && n > 0) return;
        String evidence = Passages.evidenceState(passages.current(proposalId), passages.basis(proposalId, null));
        jdbc.update("""
                INSERT IGNORE INTO answers (tenant_id, proposal_id, evidence_state, review_state, version, updated_at)
                VALUES (?, ?, ?, 'NOT_REVIEWED', 0, ?)""", tenantId, proposalId, evidence, now());
    }

    AnswerRow lockAnswer(String tenantId, String proposalId) {
        return jdbc.queryForObject("""
                SELECT id, evidence_state, review_state, current_decision_id, version FROM answers
                 WHERE tenant_id = ? AND proposal_id = ? FOR UPDATE""",
                (rs, i) -> new AnswerRow(rs.getLong(1), rs.getString(2), rs.getString(3), (Long) rs.getObject(4, Long.class), rs.getInt(5)),
                tenantId, proposalId);
    }

    /**
     * What a request asks for. Two requests with the same key are the same request only if this matches:
     * same proposal, same action, same written answer, made on the same answer version.
     */
    static String fingerprint(String proposalId, String action, String answerText, int expectedVersion) {
        String text = "CORRECT".equals(action) && answerText != null ? answerText.strip() : "";
        String joined = String.join("\u0000", proposalId, String.valueOf(action), text, Integer.toString(expectedVersion));
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(joined.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    /** A known key: the same request is replayed with the decision it recorded; another request under that key is refused. */
    private Views.DecisionResult replayOrRefuse(String tenantId, String idempotencyKey, String fingerprint) {
        record Known(long id, String fingerprint) {}
        List<Known> known = jdbc.query("SELECT id, request_fingerprint FROM decisions WHERE tenant_id = ? AND idempotency_key = ?",
                (rs, i) -> new Known(rs.getLong(1), rs.getString(2)), tenantId, idempotencyKey);
        if (known.isEmpty()) return null;
        if (!Objects.equals(known.get(0).fingerprint(), fingerprint)) {
            throw new ApiException(422, "This Idempotency-Key was already used for a different request. Send a new key.");
        }
        return new Views.DecisionResult(decision(tenantId, known.get(0).id()), true);
    }

    /**
     * Records an analyst decision. Order matters: lock the answer row, replay a known idempotency key
     * (or refuse it if it was used for another request, 422), then refuse a decision made on a stale version (409).
     * READ COMMITTED, not MySQL's default REPEATABLE READ: a twin request waiting on the row lock must see the
     * decision its twin just committed. Under a snapshot it would miss it and answer 409 or 404 instead of replaying.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public Views.DecisionResult decide(CurrentUser user, String proposalId, String action, String answerText,
                                       Integer expectedVersion, String idempotencyKey) {
        if (idempotencyKey == null || idempotencyKey.isBlank() || idempotencyKey.length() > 80) {
            throw new ApiException(400, "Send an Idempotency-Key header (1 to 80 characters).");
        }
        if (expectedVersion == null) throw new ApiException(400, "Send expectedVersion: the version of the answer you were looking at.");
        List<ProposalRow> found = jdbc.query("SELECT id, status FROM proposals WHERE id = ?", (rs, i) -> new ProposalRow(rs.getString(1), rs.getString(2)), proposalId);
        if (found.isEmpty()) throw new ApiException(404, "No such question for this vendor.");
        ProposalRow proposal = found.get(0);

        String fingerprint = fingerprint(proposalId, action, answerText, expectedVersion);

        ensureAnswer(user.tenantId(), proposalId);
        AnswerRow answer = lockAnswer(user.tenantId(), proposalId);

        Views.DecisionResult replay = replayOrRefuse(user.tenantId(), idempotencyKey, fingerprint);
        if (replay != null) return replay;

        if (answer.version() != expectedVersion) {
            throw new ApiException(409, "This answer changed since you opened it. Reload it and decide again.", Map.of("currentVersion", answer.version()));
        }

        List<Passages.Current> current = passages.current(proposalId);
        String text = null;
        if ("ACCEPT".equals(action)) {
            if (!"found".equals(proposal.status())) {
                throw new ApiException(422, "Only a public statement can be accepted as is. Write the answer instead.");
            }
            if (current.stream().anyMatch(c -> !c.found())) {
                throw new ApiException(422, "The quoted sentence is no longer on the page. Write the answer instead.");
            }
        } else if ("CORRECT".equals(action)) {
            text = answerText == null ? "" : answerText.strip();
            if (text.isEmpty() || text.length() > 2000) throw new ApiException(422, "Write the answer (1 to 2000 characters).");
        } else {
            throw new ApiException(400, "action must be ACCEPT or CORRECT.");
        }

        long decisionId;
        try {
            var keys = new GeneratedKeyHolder();
            final String finalText = text;
            jdbc.update(con -> {
                var ps = con.prepareStatement("""
                        INSERT INTO decisions (tenant_id, proposal_id, action, answer_text, author_id, created_at, idempotency_key, request_fingerprint, answer_version)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""", new String[] {"id"});
                ps.setString(1, user.tenantId());
                ps.setString(2, proposalId);
                ps.setString(3, action);
                ps.setString(4, finalText);
                ps.setString(5, user.userId());
                ps.setTimestamp(6, now());
                ps.setString(7, idempotencyKey);
                ps.setString(8, fingerprint);
                ps.setInt(9, answer.version());
                return ps;
            }, keys);
            decisionId = keys.getKey().longValue();
        } catch (DuplicateKeyException e) {
            // The same key, committed meanwhile by a request on another answer row (no shared lock). READ COMMITTED sees it.
            Views.DecisionResult twin = replayOrRefuse(user.tenantId(), idempotencyKey, fingerprint);
            if (twin != null) return twin;
            throw new ApiException(409, "This request was already recorded.");
        }
        for (Passages.Current c : current) {
            if (c.found()) {
                jdbc.update("INSERT INTO decision_basis (decision_id, citation_index, source_version_id, context_hash) VALUES (?, ?, ?, ?)",
                        decisionId, c.citationIndex(), c.sourceVersionId(), c.contextHash());
            }
        }
        String evidence = current.isEmpty() ? "NONE" : current.stream().allMatch(Passages.Current::found) ? "CURRENT" : "OUTDATED";
        jdbc.update("""
                UPDATE answers SET review_state = 'REVIEWED', evidence_state = ?, current_decision_id = ?, version = version + 1, updated_at = ?
                 WHERE id = ?""", evidence, decisionId, now(), answer.id());
        return new Views.DecisionResult(decision(user.tenantId(), decisionId), false);
    }

    /** A decision of the caller's tenant only. Another tenant's id answers 404, as if it did not exist. */
    public Views.Decision decision(String tenantId, long id) {
        List<Views.Decision> rows = jdbc.query("""
                SELECT d.id, d.proposal_id, d.action, d.answer_text, u.display_name, d.created_at, d.answer_version
                  FROM decisions d JOIN users u ON u.id = d.author_id
                 WHERE d.id = ? AND d.tenant_id = ?""",
                (rs, i) -> new Views.Decision(rs.getLong(1), rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5),
                        rs.getTimestamp(6).toInstant().toString(), rs.getInt(7), basis(rs.getLong(1))),
                id, tenantId);
        if (rows.isEmpty()) throw new ApiException(404, "No such decision.");
        return rows.get(0);
    }

    private List<Views.Basis> basis(long decisionId) {
        return jdbc.query("""
                SELECT b.citation_index, sv.label, b.context_hash FROM decision_basis b
                  JOIN source_versions sv ON sv.id = b.source_version_id WHERE b.decision_id = ? ORDER BY b.citation_index""",
                (rs, i) -> new Views.Basis(rs.getInt(1), rs.getString(2), rs.getString(3)), decisionId);
    }

    @Transactional
    public Views.Review review(CurrentUser user) {
        var vendors = jdbc.query("SELECT id, name, simulated FROM vendors ORDER BY simulated, name",
                (rs, i) -> new Views.Vendor(rs.getString(1), rs.getString(2), rs.getBoolean(3)));
        var questions = jdbc.query("SELECT id, text, sort_order FROM questions ORDER BY sort_order",
                (rs, i) -> new Views.Question(rs.getString(1), rs.getString(2), rs.getInt(3)));
        var sources = jdbc.query("SELECT id, vendor_id, url, title, service, simulated FROM sources ORDER BY id", (rs, i) -> {
            String id = rs.getString(1);
            var loaded = jdbc.query("SELECT label, change_note, captured_at, page_hash, document_date FROM source_versions WHERE source_id = ? ORDER BY id",
                    (r, j) -> new Views.Version(r.getString(1), r.getString(2),
                            r.getTimestamp(3) == null ? null : r.getTimestamp(3).toInstant().toString(), r.getString(4), r.getString(5)), id);
            var options = jdbc.query("SELECT label, change_note FROM source_version_options WHERE source_id = ? ORDER BY label",
                    (r, j) -> new Views.Option(r.getString(1), r.getString(2)), id);
            return new Views.Source(id, rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5), rs.getBoolean(6), loaded, options);
        });

        List<Views.Item> items = new ArrayList<>();
        var proposals = jdbc.query("SELECT p.id, p.vendor_id, p.question_id, p.status, p.answer, p.note FROM proposals p JOIN questions q ON q.id = p.question_id ORDER BY p.vendor_id, q.sort_order",
                (rs, i) -> new String[] {rs.getString(1), rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5), rs.getString(6)});
        for (String[] p : proposals) {
            ensureAnswer(user.tenantId(), p[0]);
            AnswerRow a = jdbc.queryForObject("SELECT id, evidence_state, review_state, current_decision_id, version FROM answers WHERE tenant_id = ? AND proposal_id = ?",
                    (rs, i) -> new AnswerRow(rs.getLong(1), rs.getString(2), rs.getString(3), (Long) rs.getObject(4, Long.class), rs.getInt(5)),
                    user.tenantId(), p[0]);
            var current = passages.current(p[0]);
            var citations = jdbc.query("""
                    SELECT c.citation_index, c.source_id, c.excerpt, sv.label, pc.context_hash, pc.context_text, pc.before_text, pc.after_text
                      FROM citations c JOIN source_versions sv ON sv.id = c.source_version_id
                      JOIN passage_checks pc ON pc.source_version_id = c.source_version_id AND pc.proposal_id = c.proposal_id AND pc.citation_index = c.citation_index
                     WHERE c.proposal_id = ? ORDER BY c.citation_index""", (rs, i) -> {
                int idx = rs.getInt(1);
                var terms = jdbc.queryForList("SELECT term FROM citation_scope_terms WHERE proposal_id = ? AND citation_index = ? ORDER BY position", String.class, p[0], idx);
                var original = new Views.Passage(rs.getString(4), true, rs.getString(5), rs.getString(6), rs.getString(7), rs.getString(8));
                var cur = current.stream().filter(c -> c.citationIndex() == idx).findFirst()
                        .map(c -> new Views.Passage(c.versionLabel(), c.found(), c.contextHash(), c.context(), c.before(), c.after())).orElse(original);
                return new Views.Citation(idx, rs.getString(2), rs.getString(3), terms, original, cur);
            }, p[0]);
            var history = jdbc.queryForList("SELECT id FROM decisions WHERE tenant_id = ? AND proposal_id = ? ORDER BY id DESC", Long.class, user.tenantId(), p[0])
                    .stream().map(id -> decision(user.tenantId(), id)).toList();
            items.add(new Views.Item(p[0], p[1], p[2], p[3], p[4], p[5], citations, a.evidenceState(), a.reviewState(), a.version(),
                    a.decisionId() == null ? null : decision(user.tenantId(), a.decisionId()), history));
        }
        return new Views.Review("api", new Views.Viewer(user.displayName(), user.tenantName()), vendors, questions, sources, items);
    }

    Timestamp now() { return Timestamp.from(Instant.now(clock)); }
}
