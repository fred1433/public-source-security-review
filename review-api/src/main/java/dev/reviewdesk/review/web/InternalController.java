package dev.reviewdesk.review.web;

import dev.reviewdesk.review.service.ApiException;
import dev.reviewdesk.review.service.ImportPayload;
import dev.reviewdesk.review.service.IngestService;
import dev.reviewdesk.review.service.Views;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Called by the ingestion service only (service token checked in {@link AuthFilter}). */
@RestController
@RequestMapping("/internal")
public class InternalController {

    private final IngestService ingest;
    private final boolean resetEnabled;

    public InternalController(IngestService ingest, @Value("${review.demo-reset-enabled}") boolean resetEnabled) {
        this.ingest = ingest;
        this.resetEnabled = resetEnabled;
    }

    @PostMapping("/imports")
    public Map<String, Integer> importAll(@RequestBody ImportPayload.Data data) {
        return ingest.importAll(data);
    }

    @PostMapping("/source-versions")
    public Views.VersionResult loadVersion(@RequestBody ImportPayload.NewVersion version) {
        return ingest.loadVersion(version);
    }

    @PostMapping("/demo-reset")
    public Map<String, Boolean> reset() {
        if (!resetEnabled) throw new ApiException(404, "Not found.");
        ingest.resetDemo();
        return Map.of("reset", true);
    }
}
