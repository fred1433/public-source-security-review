package dev.reviewdesk.review.service;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Writes what the ingestion service sends. Checks again what it can, because a second gate is cheap. */
@Service
public class IngestService {

    private final JdbcTemplate jdbc;
    private final Passages passages;
    private final Clock clock;

    public IngestService(JdbcTemplate jdbc, Passages passages, Clock clock) {
        this.jdbc = jdbc;
        this.passages = passages;
        this.clock = clock;
    }

    static String norm(String s) { return s == null ? "" : s.replaceAll("[\\s\\u00a0]+", " ").strip(); }

    static List<String> problems(ImportPayload.Proposal p) {
        List<String> out = new ArrayList<>();
        if (p.note() == null || p.note().matches(".*\\d.*")) out.add(p.id() + ": the note must exist and carry no number");
        for (ImportPayload.Citation c : p.citations()) {
            String excerpt = norm(c.excerpt());
            if (c.context() == null || !norm(c.context()).contains(excerpt)) out.add(p.id() + ": quoted sentence " + c.index() + " is not in its passage");
            for (String term : c.scopeTerms()) {
                if (!excerpt.contains(norm(term))) out.add(p.id() + ": scope \"" + term + "\" is not in quoted sentence " + c.index());
            }
        }
        if ("found".equals(p.status()) && p.citations().isEmpty()) out.add(p.id() + ": a found statement needs a quoted sentence");
        return out;
    }

    /** Idempotent: a proposal already imported is left as it is, so decisions keep pointing at what was reviewed. */
    @Transactional
    public Map<String, Integer> importAll(ImportPayload.Data data) {
        List<String> errs = data.proposals().stream().flatMap(p -> problems(p).stream()).toList();
        if (!errs.isEmpty()) throw new ApiException(422, "Import refused.", errs);

        for (var v : data.vendors()) {
            jdbc.update("INSERT INTO vendors (id, name, simulated) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE name = VALUES(name)", v.id(), v.name(), v.simulated());
        }
        for (var q : data.questions()) {
            jdbc.update("INSERT INTO questions (id, text, sort_order) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE text = VALUES(text), sort_order = VALUES(sort_order)", q.id(), q.text(), q.order());
        }
        int versionsAdded = 0;
        for (var s : data.sources()) {
            jdbc.update("INSERT INTO sources (id, vendor_id, url, title, service, simulated) VALUES (?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE title = VALUES(title)",
                    s.id(), s.vendorId(), s.url(), s.title(), s.service(), s.simulated());
            for (var o : s.versions()) {
                jdbc.update("INSERT IGNORE INTO source_version_options (source_id, label, change_note) VALUES (?, ?, ?)", s.id(), o.label(), o.change());
            }
            Integer have = jdbc.queryForObject("SELECT COUNT(*) FROM source_versions WHERE source_id = ?", Integer.class, s.id());
            if (have == 0 && !s.versions().isEmpty()) {
                insertVersion(s.id(), s.versions().get(0).label(), s.versions().get(0).change(), s.versions().get(0).capturedAt(),
                        s.versions().get(0).pageHash(), s.versions().get(0).documentDate(), s.versions().get(0).checks());
                versionsAdded++;
            }
        }
        int added = 0;
        for (var p : data.proposals()) {
            Integer exists = jdbc.queryForObject("SELECT COUNT(*) FROM proposals WHERE id = ?", Integer.class, p.id());
            if (exists > 0) continue;
            jdbc.update("INSERT INTO proposals (id, vendor_id, question_id, status, answer, note, imported_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                    p.id(), p.vendorId(), p.questionId(), p.status(), p.answer(), p.note(), now());
            for (var c : p.citations()) {
                Long versionId = jdbc.queryForObject("SELECT id FROM source_versions WHERE source_id = ? AND label = ?", Long.class, c.sourceId(), c.sourceVersion());
                jdbc.update("INSERT INTO citations (proposal_id, citation_index, source_id, source_version_id, excerpt, context_hash) VALUES (?, ?, ?, ?, ?, ?)",
                        p.id(), c.index(), c.sourceId(), versionId, c.excerpt(), c.contextHash());
                for (int i = 0; i < c.scopeTerms().size(); i++) {
                    jdbc.update("INSERT INTO citation_scope_terms (proposal_id, citation_index, position, term) VALUES (?, ?, ?, ?)", p.id(), c.index(), i, c.scopeTerms().get(i));
                }
            }
            added++;
        }
        return Map.of("proposalsAdded", added, "sourceVersionsAdded", versionsAdded);
    }

    private long insertVersion(String sourceId, String label, String change, String capturedAt, String pageHash, String documentDate,
                               List<ImportPayload.Check> checks) {
        var keys = new GeneratedKeyHolder();
        jdbc.update(con -> {
            var ps = con.prepareStatement("""
                    INSERT INTO source_versions (source_id, label, change_note, captured_at, page_hash, document_date, loaded_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)""", new String[] {"id"});
            ps.setString(1, sourceId);
            ps.setString(2, label);
            ps.setString(3, change);
            ps.setTimestamp(4, capturedAt == null ? null : Timestamp.from(Instant.parse(capturedAt)));
            ps.setString(5, pageHash);
            ps.setString(6, documentDate);
            ps.setTimestamp(7, now());
            return ps;
        }, keys);
        long id = keys.getKey().longValue();
        for (var c : checks) {
            jdbc.update("""
                    INSERT INTO passage_checks (source_version_id, proposal_id, citation_index, excerpt_found, context_hash, context_text, before_text, after_text)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)""", id, c.proposalId(), c.citationIndex(), c.excerptFound(), c.contextHash(), c.context(), c.before(), c.after());
        }
        return id;
    }

    /**
     * Stores a later version of a page and flags the answers whose quoted passage changed or vanished.
     * Proposals, earlier versions and decisions are never rewritten.
     */
    @Transactional
    public Views.VersionResult loadVersion(ImportPayload.NewVersion v) {
        Integer known = jdbc.queryForObject("SELECT COUNT(*) FROM sources WHERE id = ?", Integer.class, v.sourceId());
        if (known == 0) throw new ApiException(404, "Unknown source.");
        Integer dup = jdbc.queryForObject("SELECT COUNT(*) FROM source_versions WHERE source_id = ? AND label = ?", Integer.class, v.sourceId(), v.label());
        if (dup > 0) throw new ApiException(409, "Version " + v.label() + " is already loaded.");

        Set<String> expected = new HashSet<>(jdbc.queryForList("SELECT CONCAT(proposal_id, '#', citation_index) FROM citations WHERE source_id = ?", String.class, v.sourceId()));
        Set<String> given = new HashSet<>();
        for (var c : v.checks()) given.add(c.proposalId() + "#" + c.citationIndex());
        if (!expected.equals(given)) throw new ApiException(422, "The version must report on every sentence quoted from this page, and only those.");

        String previousHash = jdbc.queryForObject("SELECT page_hash FROM source_versions WHERE source_id = ? ORDER BY id DESC LIMIT 1", String.class, v.sourceId());
        insertVersion(v.sourceId(), v.label(), v.change(), v.capturedAt(), v.pageHash(), v.documentDate(), v.checks());

        int changed = 0;
        int unchanged = 0;
        int flagged = 0;
        List<String> proposalIds = jdbc.queryForList("SELECT DISTINCT proposal_id FROM citations WHERE source_id = ?", String.class, v.sourceId());
        for (String proposalId : proposalIds) {
            var current = passages.current(proposalId);
            var original = passages.basis(proposalId, null);
            for (var c : current) {
                if (c.found() && c.contextHash().equals(original.get(c.citationIndex()))) unchanged++; else changed++;
            }
            var answers = jdbc.query("SELECT id, review_state, current_decision_id FROM answers WHERE proposal_id = ? FOR UPDATE",
                    (rs, i) -> new Object[] {rs.getLong(1), rs.getString(2), rs.getObject(3, Long.class)}, proposalId);
            for (Object[] a : answers) {
                if (!Passages.changedSince(current, passages.basis(proposalId, (Long) a[2]))) continue;
                String review = "REVIEWED".equals(a[1]) ? "NEEDS_RE_REVIEW" : (String) a[1];
                jdbc.update("UPDATE answers SET evidence_state = 'OUTDATED', review_state = ?, version = version + 1, updated_at = ? WHERE id = ?",
                        review, now(), a[0]);
                if ("NEEDS_RE_REVIEW".equals(review)) flagged++;
            }
        }
        return new Views.VersionResult(v.sourceId(), v.label(), !v.pageHash().equals(previousHash), changed, unchanged, flagged);
    }

    /** Demo only (DEMO_RESET_ENABLED): forget decisions and later page versions. */
    @Transactional
    public void resetDemo() {
        jdbc.update("UPDATE answers SET current_decision_id = NULL");
        jdbc.update("DELETE FROM answers");
        jdbc.update("DELETE FROM decision_basis");
        jdbc.update("DELETE FROM decisions");
        jdbc.update("""
                DELETE pc FROM passage_checks pc JOIN source_versions sv ON sv.id = pc.source_version_id
                 WHERE sv.id NOT IN (SELECT source_version_id FROM citations)""");
        jdbc.update("DELETE FROM source_versions WHERE id NOT IN (SELECT source_version_id FROM citations)");
    }

    Timestamp now() { return Timestamp.from(Instant.now(clock)); }
}
