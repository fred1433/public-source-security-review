package dev.reviewdesk.review.service;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** Reads where each cited sentence stands: in the version it was quoted from, and in the latest loaded version. */
@Component
public class Passages {

    public record Current(int citationIndex, long sourceVersionId, String versionLabel, boolean found, String contextHash,
                          String context, String before, String after) {}

    private final JdbcTemplate jdbc;

    public Passages(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    public List<Current> current(String proposalId) {
        return jdbc.query("""
                SELECT c.citation_index, sv.id, sv.label, pc.excerpt_found, pc.context_hash, pc.context_text, pc.before_text, pc.after_text
                  FROM citations c
                  JOIN source_versions sv ON sv.id = (SELECT MAX(v.id) FROM source_versions v WHERE v.source_id = c.source_id)
                  JOIN passage_checks pc ON pc.source_version_id = sv.id AND pc.proposal_id = c.proposal_id AND pc.citation_index = c.citation_index
                 WHERE c.proposal_id = ?
                 ORDER BY c.citation_index""",
                (rs, i) -> new Current(rs.getInt(1), rs.getLong(2), rs.getString(3), rs.getBoolean(4), rs.getString(5),
                        rs.getString(6), rs.getString(7), rs.getString(8)),
                proposalId);
    }

    /** The passage hashes the answer currently stands on: its decision's basis, or the hashes the proposal was made on. */
    public Map<Integer, String> basis(String proposalId, Long decisionId) {
        Map<Integer, String> out = new HashMap<>();
        if (decisionId != null) {
            jdbc.query("SELECT citation_index, context_hash FROM decision_basis WHERE decision_id = ?",
                    rs -> { out.put(rs.getInt(1), rs.getString(2)); }, decisionId);
            return out;
        }
        jdbc.query("SELECT citation_index, context_hash FROM citations WHERE proposal_id = ?",
                rs -> { out.put(rs.getInt(1), rs.getString(2)); }, proposalId);
        return out;
    }

    /**
     * True when a quoted passage differs from the one the answer stands on, or has vanished since.
     * A sentence that was already gone when the analyst decided is not a new change.
     */
    public static boolean changedSince(List<Current> current, Map<Integer, String> basis) {
        for (Current c : current) {
            String was = basis.get(c.citationIndex());
            if (c.found() ? !c.contextHash().equals(was) : was != null) return true;
        }
        return false;
    }

    /** NONE when nothing is quoted; OUTDATED when a quoted passage is gone or changed since the basis. */
    public static String evidenceState(List<Current> current, Map<Integer, String> basis) {
        if (current.isEmpty()) return "NONE";
        boolean allFound = current.stream().allMatch(Current::found);
        return allFound && !changedSince(current, basis) ? "CURRENT" : "OUTDATED";
    }
}
