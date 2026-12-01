package dev.reviewdesk.review.service;

import java.util.List;

/** JSON shapes returned by the API. The Angular app reads the same shapes in its static mode. */
public final class Views {
    private Views() {}

    public record Review(String mode, Viewer viewer, List<Vendor> vendors, List<Question> questions, List<Source> sources, List<Item> items) {}
    public record Viewer(String name, String tenant) {}
    public record Vendor(String id, String name, boolean simulated) {}
    public record Question(String id, String text, int order) {}
    public record Source(String id, String vendorId, String url, String title, String service, boolean simulated,
                         List<Version> loaded, List<Option> available) {}
    public record Version(String label, String change, String capturedAt, String pageHash, String documentDate) {}
    public record Option(String label, String change) {}
    public record Passage(String versionLabel, boolean found, String contextHash, String context, String before, String after) {}
    public record Citation(int index, String sourceId, String excerpt, List<String> scopeTerms, Passage original, Passage current) {}
    public record Basis(int citationIndex, String versionLabel, String contextHash) {}
    public record Decision(long id, String proposalId, String action, String answerText, String author, String createdAt,
                           int answerVersion, List<Basis> basis) {}
    public record Item(String proposalId, String vendorId, String questionId, String status, String answer, String note,
                       List<Citation> citations, String evidenceState, String reviewState, int version,
                       Decision decision, List<Decision> history) {}
    public record DecisionResult(Decision decision, boolean replay) {}
    public record VersionResult(String sourceId, String label, boolean pageHashChanged, int passagesChanged,
                                int passagesUnchanged, int answersFlagged) {}
}
