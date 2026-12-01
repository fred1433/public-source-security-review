package dev.reviewdesk.review.web;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * /api/** needs a user token; /internal/** needs the service token shared with the ingestion service.
 * The tenant of every /api request is the tenant of the token's user, looked up here.
 */
@Component
public class AuthFilter extends OncePerRequestFilter {

    private final JdbcTemplate jdbc;
    private final byte[] serviceToken;

    public AuthFilter(JdbcTemplate jdbc, @Value("${review.service-token}") String serviceToken) {
        this.jdbc = jdbc;
        this.serviceToken = serviceToken.getBytes(StandardCharsets.UTF_8);
    }

    @Override
    protected void doFilterInternal(HttpServletRequest req, HttpServletResponse res, FilterChain chain)
            throws ServletException, IOException {
        String path = req.getRequestURI();
        if (path.startsWith("/internal/")) {
            String given = req.getHeader("X-Service-Token");
            if (serviceToken.length == 0 || given == null
                    || !MessageDigest.isEqual(serviceToken, given.getBytes(StandardCharsets.UTF_8))) {
                deny(res, "Service token missing or wrong.");
                return;
            }
        } else if (path.startsWith("/api/")) {
            String header = req.getHeader("Authorization");
            if (header == null || !header.startsWith("Bearer ")) {
                deny(res, "Sign in first: send a bearer token.");
                return;
            }
            List<CurrentUser> users = jdbc.query(
                    "SELECT u.id, u.tenant_id, u.display_name, t.name FROM users u JOIN tenants t ON t.id = u.tenant_id WHERE u.token_sha256 = ?",
                    (rs, i) -> new CurrentUser(rs.getString(1), rs.getString(2), rs.getString(3), rs.getString(4)),
                    sha256(header.substring(7).trim()));
            if (users.isEmpty()) {
                deny(res, "Unknown token.");
                return;
            }
            req.setAttribute(CurrentUser.ATTRIBUTE, users.get(0));
        }
        chain.doFilter(req, res);
    }

    private static void deny(HttpServletResponse res, String message) throws IOException {
        res.setStatus(401);
        res.setContentType("application/json");
        res.getWriter().write("{\"error\":\"" + message + "\"}");
    }

    static String sha256(String s) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
