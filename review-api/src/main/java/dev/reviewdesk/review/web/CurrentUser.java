package dev.reviewdesk.review.web;

/** The caller, resolved from the bearer token by {@link AuthFilter}. The tenant never comes from the request. */
public record CurrentUser(String userId, String tenantId, String displayName, String tenantName) {
    public static final String ATTRIBUTE = "reviewdesk.currentUser";
}
