package dev.reviewdesk.review.web;

import dev.reviewdesk.review.service.ReviewService;
import dev.reviewdesk.review.service.Views;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api")
public class ReviewController {

    /** Any tenant field a client sends is ignored: the tenant comes from the token. */
    public record DecisionRequest(String action, String answerText, Integer expectedVersion) {}

    private final ReviewService reviews;

    public ReviewController(ReviewService reviews) { this.reviews = reviews; }

    @GetMapping("/review")
    public Views.Review review(@RequestAttribute(CurrentUser.ATTRIBUTE) CurrentUser user) {
        return reviews.review(user);
    }

    @PostMapping("/proposals/{proposalId}/decisions")
    public ResponseEntity<Views.Decision> decide(@RequestAttribute(CurrentUser.ATTRIBUTE) CurrentUser user,
                                                 @PathVariable String proposalId,
                                                 @RequestHeader(value = "Idempotency-Key", required = false) String key,
                                                 @RequestBody DecisionRequest body) {
        var result = reviews.decide(user, proposalId, body.action(), body.answerText(), body.expectedVersion(), key);
        return ResponseEntity.status(result.replay() ? 200 : 201)
                .header("Idempotent-Replay", String.valueOf(result.replay()))
                .body(result.decision());
    }

    @GetMapping("/decisions/{id}")
    public Views.Decision decision(@RequestAttribute(CurrentUser.ATTRIBUTE) CurrentUser user, @PathVariable long id) {
        return reviews.decision(user.tenantId(), id);
    }
}
