package dev.reviewdesk.review.service;

import java.util.List;

/** What the ingestion service sends. Mirrors ingest/src/build.ts. */
public final class ImportPayload {
    private ImportPayload() {}

    public record Data(List<Question> questions, List<Vendor> vendors, List<Source> sources, List<Proposal> proposals) {}
    public record Question(String id, String text, int order) {}
    public record Vendor(String id, String name, boolean simulated) {}
    public record Source(String id, String vendorId, String url, String title, String service, boolean simulated, List<Version> versions) {}
    public record Version(String label, String change, String capturedAt, String pageHash, String documentDate, List<Check> checks) {}
    public record Check(String proposalId, int citationIndex, boolean excerptFound, String contextHash, String context, String before, String after) {}
    public record Proposal(String id, String vendorId, String questionId, String status, String answer, String note, List<Citation> citations) {}
    public record Citation(int index, String sourceId, String excerpt, List<String> scopeTerms, String sourceVersion, String contextHash, String context) {}
    /** A later version of one source, computed by the ingestion service. */
    public record NewVersion(String sourceId, String label, String change, String capturedAt, String pageHash, String documentDate, List<Check> checks) {}
}
