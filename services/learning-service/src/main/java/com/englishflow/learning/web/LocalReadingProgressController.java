package com.englishflow.learning.web;

import com.englishflow.learning.adapter.http.LocalReadingContent;
import com.englishflow.learning.web.LearningHttpPrincipals.VerifiedLearningPrincipal;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Only bookmarks are owned here. All passages and permissions are resolved again by the content owner. */
@RestController
@RequestMapping("/internal/v1/learning/reading/local")
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name = "learning.persistence.mode", havingValue = "jdbc")
@ConditionalOnProperty(name = "learning.local.reading.enabled", havingValue = "true")
public class LocalReadingProgressController {
    private static final long MAX = 9007199254740991L;
    private static final String READ = "learning.progress.read";
    private static final String WRITE = "learning.progress.write";
    private static final String TENANT = LearningHttpPrincipals.PLATFORM_TENANT;
    private static final String POSITION = """
            SELECT article_id, content_version_id, block_id, revision, updated_at
              FROM learning_local_reading_position WHERE tenant_id=? AND principal_id=?
            """;
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final LocalReadingContent content;

    public LocalReadingProgressController(JdbcTemplate jdbc, TransactionTemplate tx, LocalReadingContent content) {
        this.jdbc = jdbc;
        this.tx = tx;
        this.content = content;
    }

    @GetMapping("/progress")
    public Map<String, Object> getLocalReadingProgress(Authentication authentication,
            @RequestParam long articleId, @RequestParam long contentVersionId) {
        VerifiedLearningPrincipal owner = LearningHttpPrincipals.require(authentication, READ);
        valid(articleId > 0 && articleId <= MAX && contentVersionId > 0 && contentVersionId <= MAX);
        var article = content.find(token(authentication), articleId, contentVersionId).orElseThrow(LocalReadingProgressController::missing);
        var rows = jdbc.query(POSITION + " AND article_id=? AND content_version_id=?",
                LocalReadingProgressController::row, TENANT, owner.subject(), articleId, contentVersionId);
        if (rows.isEmpty()) return Map.of("data", Map.of("articleId", articleId, "contentVersionId", contentVersionId, "revision", 0L));
        var current = rows.getFirst();
        if (!article.blocks().contains(current.block())) throw conflict();
        return Map.of("data", current.view());
    }

    @PutMapping("/progress")
    public Map<String, Object> updateLocalReadingProgress(Authentication authentication,
            @RequestHeader("Idempotency-Key") String key, @RequestBody Map<String, Object> body) {
        var owner = LearningHttpPrincipals.require(authentication, WRITE);
        valid(key != null && key.length() >= 16 && key.length() <= 192 && !key.isBlank()
                && body.keySet().equals(Set.of("articleId", "contentVersionId", "blockId", "expectedRevision")));
        long articleId = number(body.get("articleId"), 1);
        long version = number(body.get("contentVersionId"), 1);
        long previous = number(body.get("expectedRevision"), 0);
        String block = String.valueOf(body.get("blockId"));
        valid(block.matches("block-[1-9][0-9]{0,3}") && previous < MAX);
        var article = content.find(token(authentication), articleId, version).orElseThrow(LocalReadingProgressController::missing);
        valid(article.blocks().contains(block));
        String digest = digest(articleId + ":" + version + ":" + previous + ":" + block);
        String subject = owner.subject();
        var cached = receipt(subject, key, digest, articleId, version, block);
        if (cached != null) return Map.of("data", cached.view());
        Instant now = Instant.now().truncatedTo(ChronoUnit.MICROS);
        try {
            tx.executeWithoutResult(status -> {
                // Reserve the key first. Concurrent replays wait on this key and can only observe a committed receipt.
                jdbc.update("""
                        INSERT INTO learning_local_reading_operation
                          (tenant_id, principal_id, idempotency_key, request_digest, revision, updated_at)
                        VALUES (?, ?, ?, ?, ?, ?)
                        """, TENANT, subject, key, digest, previous + 1, Timestamp.from(now));
                if (previous == 0) {
                    jdbc.update("""
                            INSERT INTO learning_local_reading_position
                              (tenant_id, principal_id, article_id, content_version_id, block_id, revision, updated_at)
                            VALUES (?, ?, ?, ?, ?, 1, ?)
                            """, TENANT, subject, articleId, version, block, Timestamp.from(now));
                } else if (jdbc.update("""
                        UPDATE learning_local_reading_position SET block_id=?, revision=revision+1, updated_at=?
                         WHERE tenant_id=? AND principal_id=? AND article_id=? AND content_version_id=? AND revision=?
                        """, block, Timestamp.from(now), TENANT, subject, articleId, version, previous) != 1) throw conflict();
            });
        } catch (DuplicateKeyException race) {
            var committed = receipt(subject, key, digest, articleId, version, block);
            if (committed == null) throw conflict();
            return Map.of("data", committed.view());
        }
        return Map.of("data", new Position(articleId, version, block, previous + 1, now).view());
    }

    @GetMapping("/history")
    public Map<String, Object> listLocalReadingHistory(Authentication authentication,
            @RequestParam(required = false) String cursor, @RequestParam(defaultValue = "20") int pageSize) {
        var owner = LearningHttpPrincipals.require(authentication, READ);
        valid(pageSize >= 1 && pageSize <= 100);
        var args = new ArrayList<Object>(List.of(TENANT, owner.subject()));
        String query = POSITION;
        if (cursor != null) {
            var after = Position.decode(cursor);
            query += " AND (updated_at, article_id, content_version_id) < (?, ?, ?)";
            args.add(Timestamp.from(after.at()));
            args.add(after.article());
            args.add(after.version());
        }
        args.add(pageSize + 1);
        var rows = jdbc.query(query + " ORDER BY updated_at DESC, article_id DESC, content_version_id DESC LIMIT ?",
                LocalReadingProgressController::row, args.toArray());
        boolean more = rows.size() > pageSize;
        List<Map<String, Object>> items = new ArrayList<>();
        for (Position current : rows.subList(0, Math.min(pageSize, rows.size()))) {
            var article = content.find(token(authentication), current.article(), current.version());
            if (article.isEmpty() || !article.get().blocks().contains(current.block())) continue;
            var item = current.view();
            item.put("title", article.get().title());
            item.put("cefrLevel", article.get().level());
            items.add(item);
        }
        return LocalReadingPages.page(Map.of("items", items), pageSize, more ? rows.get(pageSize - 1).cursor() : null);
    }

    private Position receipt(String subject, String key, String digest, long id, long version, String block) {
        var rows = jdbc.query("""
                SELECT request_digest, revision, updated_at FROM learning_local_reading_operation
                 WHERE tenant_id=? AND principal_id=? AND idempotency_key=?
                """, (rs, index) -> {
            if (!digest.equals(rs.getString(1))) throw conflict();
            return new Position(id, version, block, rs.getLong(2), rs.getTimestamp(3).toInstant());
        }, TENANT, subject, key);
        return rows.isEmpty() ? null : rows.getFirst();
    }

    private static Position row(java.sql.ResultSet rs, int index) throws java.sql.SQLException {
        return new Position(rs.getLong(1), rs.getLong(2), rs.getString(3), rs.getLong(4), rs.getTimestamp(5).toInstant());
    }

    private record Position(long article, long version, String block, long revision, Instant at) {
        Map<String, Object> view() {
            return new LinkedHashMap<>(Map.of("articleId", article, "contentVersionId", version,
                    "blockId", block, "revision", revision, "updatedAt", at.toString()));
        }
        String cursor() {
            return Base64.getUrlEncoder().withoutPadding().encodeToString(
                    (at + "|" + article + "|" + version).getBytes(StandardCharsets.US_ASCII));
        }
        static Position decode(String cursor) {
            valid(cursor.matches("[A-Za-z0-9_-]{1,192}"));
            try {
                var parts = new String(Base64.getUrlDecoder().decode(cursor), StandardCharsets.US_ASCII).split("[|]", -1);
                if (parts.length == 3) {
                    var pin = new Position(Long.parseLong(parts[1]), Long.parseLong(parts[2]), null, 0, Instant.parse(parts[0]));
                    if (pin.article > 0 && pin.version > 0 && pin.at.getEpochSecond() > 0
                            && pin.at.getEpochSecond() <= Integer.MAX_VALUE && pin.cursor().equals(cursor)) return pin;
                }
            } catch (IllegalArgumentException | java.time.DateTimeException ignored) {
                // Invalid cursors must not silently reopen page one.
            }
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "invalid reading cursor");
        }
    }

    private static long number(Object value, int minimum) {
        valid(value instanceof Integer || value instanceof Long);
        long n = ((Number) value).longValue();
        valid(n >= minimum && n <= MAX);
        return n;
    }

    private static String token(Authentication authentication) {
        return ((JwtAuthenticationToken) authentication).getToken().getTokenValue();
    }

    private static String digest(String canonical) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(canonical.getBytes(StandardCharsets.US_ASCII)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static void valid(boolean ok) {
        if (!ok) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "invalid reading request");
    }

    private static ResponseStatusException conflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT, "reading position changed, reload before saving");
    }

    private static ResponseStatusException missing() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, "article version unavailable");
    }
}
