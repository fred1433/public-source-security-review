package dev.reviewdesk.review.service;

/** An error with the HTTP status it maps to and a message written for the person using the screen. */
public class ApiException extends RuntimeException {
    private final int status;
    private final transient Object detail;

    public ApiException(int status, String message) { this(status, message, null); }

    public ApiException(int status, String message, Object detail) {
        super(message);
        this.status = status;
        this.detail = detail;
    }

    public int status() { return status; }
    public Object detail() { return detail; }
}
