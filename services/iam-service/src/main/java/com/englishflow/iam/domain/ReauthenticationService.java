package com.englishflow.iam.domain;

import java.security.SecureRandom;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.Objects;

import org.springframework.jdbc.core.JdbcTemplate;

/**
 * Asks for the password again before something that cannot easily be undone, and hands back a reference that
 * works once, for one purpose, for five minutes.
 */
public final class ReauthenticationService {
    public enum Purpose { ACCOUNT_DELETION, ACCOUNT_DELETION_CANCEL, DATA_EXPORT }

    public record Reauthentication(String reference, Purpose purpose, Instant expiresAt) { }

    private static final Duration VALID_FOR = Duration.ofMinutes(5);

    private final PasswordAccountService passwords;
    private final JdbcTemplate jdbc;
    private final Clock clock;
    private final SecureRandom random = new SecureRandom();

    public ReauthenticationService(PasswordAccountService passwords, JdbcTemplate jdbc, Clock clock) {
        this.passwords = Objects.requireNonNull(passwords, "passwords");
        this.jdbc = Objects.requireNonNull(jdbc, "jdbc");
        this.clock = Objects.requireNonNull(clock, "clock");
    }

    /** A wrong password counts towards the same lockout as a failed sign-in. */
    public Reauthentication confirm(PrincipalId principal, String password, Purpose purpose) {
        passwords.authenticate(passwords.find(principal).identifier(), password);
        byte[] bytes = new byte[24];
        random.nextBytes(bytes);
        String reference = "reauth_" + HexFormat.of().formatHex(bytes);
        Instant now = Instant.now(clock);
        Instant expiresAt = now.plus(VALID_FOR);
        jdbc.update("DELETE FROM iam_reauthentication WHERE expires_at < ?", Timestamp.from(now.minus(Duration.ofDays(1))));
        jdbc.update("INSERT INTO iam_reauthentication (reference_digest, principal_id, purpose, created_at, expires_at)"
                + " VALUES (?, ?, ?, ?, ?)", SecretDigests.sha256Hex(reference), principal.toString(), purpose.name(),
                Timestamp.from(now), Timestamp.from(expiresAt));
        return new Reauthentication(reference, purpose, expiresAt);
    }

    /** True exactly once for a reference that matches the person and the purpose and has not expired. */
    public boolean consume(String reference, PrincipalId principal, Purpose purpose) {
        if (reference == null || !reference.startsWith("reauth_") || reference.length() > 160) return false;
        Timestamp now = Timestamp.from(Instant.now(clock));
        return jdbc.update("UPDATE iam_reauthentication SET consumed_at = ? WHERE reference_digest = ? AND principal_id = ?"
                + " AND purpose = ? AND consumed_at IS NULL AND expires_at > ?", now,
                SecretDigests.sha256Hex(reference), principal.toString(), purpose.name(), now) == 1;
    }
}
