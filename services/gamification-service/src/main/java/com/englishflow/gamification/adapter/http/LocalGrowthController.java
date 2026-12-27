package com.englishflow.gamification.adapter.http;

import com.englishflow.gamification.domain.LocalGrowthRules;
import com.englishflow.gamification.domain.LocalGrowthRules.Award;
import com.englishflow.gamification.domain.LocalGrowthRules.Rank;
import com.englishflow.gamification.domain.LocalGrowthRules.View;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.LocalDate;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

/** L15-02/03. Only the isolated game ledger participates. Membership is explicit and expires weekly. */
@RestController
@RequestMapping("/internal/v1/gamification/games/local/growth")
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name = "gamification.local.games.enabled", havingValue = "true")
public class LocalGrowthController {
    private static final String KEY = "local-growth-v1";
    private static final String AWARD = "local-game-award:";
    private static final String REVOKE = "local-game-revoke:";
    private static final SecureRandom RANDOM = new SecureRandom();
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final GamificationPrincipalResolver principals;
    private final Clock clock;

    @org.springframework.beans.factory.annotation.Autowired
    public LocalGrowthController(JdbcTemplate jdbc, ObjectMapper mapper, GamificationPrincipalResolver principals) {
        this(jdbc,mapper,principals,Clock.systemUTC());
    }

    LocalGrowthController(JdbcTemplate jdbc,ObjectMapper mapper,GamificationPrincipalResolver principals,
                          Clock clock) {
        this.clock=clock.withZone(LocalGrowthRules.ZONE);
        this.jdbc = jdbc;
        this.mapper = mapper;
        this.principals = principals;
    }

    private record Owner(long revision, LocalGrowthRules.Profile profile) {}
    private record Earning(String sessionId, String gameCode, String day, int xp, String scope) {}

    private String owner(Authentication auth) {
        String subject = principals.requireUser(auth);
        var jwt = (JwtAuthenticationToken) auth;
        var token = jwt.getToken();
        if (!"PASSED".equals(token.getClaimAsString("adult_gate"))
                || !"GRANTED".equals(token.getClaimAsString("consent_state"))
                || !"ACTIVE".equals(token.getClaimAsString("account_status"))
                || !"phase-1".equals(token.getClaimAsString("phase"))
                || jwt.getAuthorities().stream().noneMatch(a -> "PERM_gamification.game.play.self".equals(a.getAuthority())))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "local growth access denied");
        return subject;
    }

    @GetMapping
    @Transactional(readOnly = true)
    public Map<String, View> current(Authentication auth) {
        String subject = owner(auth);
        Owner state = load(subject, false);
        LocalDate today = LocalDate.now(clock);
        LocalDate monday = LocalGrowthRules.monday(today);
        List<Rank> board = state.profile.joined(monday) ? ranking(subject, monday, today) : List.of();
        return Map.of("data", LocalGrowthRules.project(today, state.revision, state.profile, awards(subject), board));
    }

    @PostMapping
    @Transactional
    public Map<?, ?> update(Authentication auth, @RequestHeader("Idempotency-Key") String key,
                            @RequestBody Map<String, Object> body) {
        String subject = owner(auth);
        if (key == null || !key.matches("[A-Za-z0-9][A-Za-z0-9._:-]{15,127}") ||
                !(body.get("action") instanceof String action) ||
                !(body.get("expectedRevision") instanceof Integer revision) || revision < 0) throw invalid();
        Set<String> fields = switch (action) {
            case "EQUIP", "DECORATE" -> Set.of("action", "expectedRevision", "item");
            case "JOIN", "LEAVE" -> Set.of("action", "expectedRevision");
            case "REVOKE" -> Set.of("action", "expectedRevision", "awardId");
            default -> throw invalid();
        };
        if (!fields.equals(body.keySet())) throw invalid();
        jdbc.update("""
                INSERT INTO gamification_feature_state(subject_id,feature_key,version,state_json,updated_at)
                VALUES(?,?,0,?,UTC_TIMESTAMP(6)) ON DUPLICATE KEY UPDATE version=version
                """, subject, KEY, mapper.writeValueAsString(LocalGrowthRules.Profile.initial()));
        Owner state = load(subject, true);
        String requestKey = KEY + ":" + key;
        String fingerprint = fingerprint(body);
        var prior = jdbc.queryForList("""
                SELECT fingerprint,response_json FROM gamification_idempotency_record
                WHERE subject_id=? AND idempotency_key=? AND response_type='LOCAL_GROWTH_V1'
                """, subject, requestKey);
        if (!prior.isEmpty()) {
            if (!fingerprint.equals(prior.getFirst().get("fingerprint"))) throw conflict();
            return mapper.readValue(String.valueOf(prior.getFirst().get("response_json")), Map.class);
        }
        if (revision != state.revision) throw conflict();
        LocalDate today = LocalDate.now(clock);
        LocalDate monday = LocalGrowthRules.monday(today);
        var ledger = awards(subject);
        var view = LocalGrowthRules.project(today, state.revision, state.profile, ledger, List.of());
        var old = state.profile;
        LocalGrowthRules.Profile next;
        switch (action) {
            case "JOIN" -> {
                if (old.joined(monday)) throw conflict();
                byte[] bytes = new byte[6];
                RANDOM.nextBytes(bytes);
                next = new LocalGrowthRules.Profile(view.outfit(), view.room(), monday.toString(),
                        "P-" + HexFormat.of().withUpperCase().formatHex(bytes));
            }
            case "LEAVE" -> next = new LocalGrowthRules.Profile(view.outfit(), view.room(), "", "");
            case "EQUIP", "DECORATE" -> {
                if (!(body.get("item") instanceof String item)) throw invalid();
                boolean outfit = "EQUIP".equals(action);
                var choices = outfit ? LocalGrowthRules.OUTFITS : LocalGrowthRules.ROOMS;
                if (choices.stream().noneMatch(option -> option.item().equals(item))) throw invalid();
                if (!LocalGrowthRules.unlocked(choices, item, view.xp()))
                    throw new ResponseStatusException(HttpStatus.FORBIDDEN, "item locked");
                next = new LocalGrowthRules.Profile(outfit ? item : view.outfit(), outfit ? view.room() : item,
                        old.week(), old.alias());
            }
            case "REVOKE" -> {
                if (!(body.get("awardId") instanceof String id) || id.length() > 48) throw invalid();
                Award own = ledger.stream().filter(entry -> entry.awardId().equals(id)).findFirst()
                        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
                if (own.revoked()) throw conflict();
                // Retain the original receipt. The settlement guard continues to prevent a duplicate award.
                jdbc.update("""
                        INSERT INTO gamification_feature_state(subject_id,feature_key,version,state_json,updated_at)
                        VALUES(?,?,1,?,UTC_TIMESTAMP(6))
                        """, subject, REVOKE + id, mapper.writeValueAsString(
                                Map.of("awardId", id, "xpDelta", -own.xp(), "scope", "LOCAL_SYNTHETIC")));
                next = old.withoutUnavailableItems(view.xp() - own.xp());
            }
            default -> throw invalid();
        }
        int changed = jdbc.update("""
                UPDATE gamification_feature_state SET state_json=?,version=version+1,updated_at=UTC_TIMESTAMP(6)
                WHERE subject_id=? AND feature_key=? AND version=?
                """, mapper.writeValueAsString(next), subject, KEY, state.revision);
        if (changed != 1) throw conflict();
        var response = Map.of("data", Map.of("revision", state.revision + 1));
        jdbc.update("""
                INSERT INTO gamification_idempotency_record
                (subject_id,idempotency_key,fingerprint,response_type,response_json,created_at)
                VALUES(?,?,?,'LOCAL_GROWTH_V1',?,UTC_TIMESTAMP(6))
                """, subject, requestKey, fingerprint, mapper.writeValueAsString(response));
        return response;
    }

    private Owner load(String subject, boolean lock) {
        var rows = jdbc.query("SELECT version,state_json FROM gamification_feature_state " +
                        "WHERE subject_id=? AND feature_key=?" + (lock ? " FOR UPDATE" : ""),
                (rs, row) -> new Owner(rs.getLong(1), mapper.readValue(rs.getString(2), LocalGrowthRules.Profile.class)),
                subject, KEY);
        return rows.isEmpty() ? new Owner(0, LocalGrowthRules.Profile.initial()) : rows.getFirst();
    }

    private List<Award> awards(String subject) {
        return jdbc.query("""
                SELECT a.feature_key, a.state_json, r.feature_key IS NOT NULL
                FROM gamification_feature_state a LEFT JOIN gamification_feature_state r
                ON r.subject_id=a.subject_id AND r.feature_key=CONCAT(?, SUBSTRING(a.feature_key,?))
                WHERE a.subject_id=? AND a.feature_key LIKE 'local-game-award:%'
                """, (rs, row) -> {
            Earning earning = mapper.readValue(rs.getString(2), Earning.class);
            if (!"LOCAL_SYNTHETIC".equals(earning.scope()) || !earning.sessionId().matches("round_[a-f0-9]{32}"))
                throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
            return new Award(rs.getString(1).substring(AWARD.length()), earning.day(), earning.gameCode(),
                    earning.xp(), rs.getBoolean(3));
        }, REVOKE, AWARD.length() + 1, subject);
    }

    private List<Rank> ranking(String subject, LocalDate monday, LocalDate today) {
        // Only return opt-in, week-scoped aliases, points and a self marker. No stable account identifiers.
        return jdbc.query("""
                SELECT JSON_UNQUOTE(JSON_EXTRACT(p.state_json,'$.alias')) AS board_alias,
                       SUM(IF(a.feature_key IS NOT NULL AND r.feature_key IS NULL, ?, 0)) AS points,
                       p.subject_id=? AS is_self
                  FROM gamification_feature_state p
                  LEFT JOIN gamification_feature_state a ON a.subject_id=p.subject_id
                   AND a.feature_key LIKE 'local-game-award:%'
                   AND JSON_UNQUOTE(JSON_EXTRACT(a.state_json,'$.scope'))='LOCAL_SYNTHETIC'
                   AND JSON_UNQUOTE(JSON_EXTRACT(a.state_json,'$.day')) BETWEEN ? AND ?
                  LEFT JOIN gamification_feature_state r ON r.subject_id=a.subject_id
                   AND r.feature_key=CONCAT(?,SUBSTRING(a.feature_key,?))
                 WHERE p.feature_key=? AND JSON_UNQUOTE(JSON_EXTRACT(p.state_json,'$.week'))=?
                   AND JSON_UNQUOTE(JSON_EXTRACT(p.state_json,'$.alias')) REGEXP '^P-[A-F0-9]{12}$'
                 GROUP BY p.subject_id,board_alias
                 ORDER BY points DESC,board_alias LIMIT 10
                """, (rs, row) -> new Rank(rs.getString(1), rs.getLong(2), rs.getBoolean(3)),
                LocalGrowthRules.AWARD, subject, monday.toString(), today.toString(),
                REVOKE, AWARD.length() + 1, KEY, monday.toString());
    }

    private String fingerprint(Map<String, Object> body) {
        try {
            byte[] value = mapper.writeValueAsString(new TreeMap<>(body)).getBytes(StandardCharsets.UTF_8);
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value));
        } catch (NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }
    private static ResponseStatusException invalid() { return new ResponseStatusException(HttpStatus.BAD_REQUEST); }
    private static ResponseStatusException conflict() { return new ResponseStatusException(HttpStatus.CONFLICT); }
}
