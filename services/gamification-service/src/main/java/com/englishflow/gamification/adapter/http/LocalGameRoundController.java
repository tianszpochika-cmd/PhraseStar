package com.englishflow.gamification.adapter.http;

import com.englishflow.gamification.domain.CompletionRuleCatalog;
import com.englishflow.gamification.domain.LocalGameRound;
import com.englishflow.gamification.domain.LocalGameRound.Card;
import com.englishflow.gamification.domain.LocalGrowthRules;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

/** Local synthetic exercise only. Shares the existing subject feature and idempotency stores,
 * never promotes an exercise to a trusted assessment event or grants commercial rights. */
@RestController
@RequestMapping("/internal/v1/gamification/games/local/rounds")
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name = "gamification.local.games.enabled", havingValue = "true")
public class LocalGameRoundController {
    private static final String CURRENT = "local-game-v1";
    private static final Set<String> COMMAND = Set.of("action","sessionId","expectedSeq");
    private static final Set<String> ANSWER = Set.of("action","sessionId","expectedSeq","responseToken");
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final GamificationPrincipalResolver principals;
    private final SecureRandom random = new SecureRandom();
    private final List<Card> deck;
    private final String deckVersion;
    private final Clock clock;

    @org.springframework.beans.factory.annotation.Autowired
    public LocalGameRoundController(JdbcTemplate jdbc, ObjectMapper mapper, GamificationPrincipalResolver principals,
            @Value("${gamification.local.games.deck}") String file) throws IOException {
        this(jdbc,mapper,principals,file,Clock.systemUTC());
    }

    LocalGameRoundController(JdbcTemplate jdbc,ObjectMapper mapper,GamificationPrincipalResolver principals,
                             String file,Clock clock) throws IOException {
        this.clock=clock;
        this.jdbc = jdbc;
        this.mapper = mapper;
        this.principals = principals;
        Path path = Path.of(file);
        if (!Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS) || Files.size(path)>2_000_000)
            throw new IOException("local game deck unavailable");
        String data = Files.readString(path);
        deckVersion = digest(data);
        if (!path.getFileName().toString().equals("games-" + deckVersion + ".tsv"))
            throw new IOException("local game deck changed");
        deck = data.lines().map(line -> {
            var fields = line.split("\t",-1);
            if (fields.length!=6 || !fields[0].matches("local[.]en[.][a-z0-9._-]+")
                    || !fields[1].matches("[a-z]{2,64}") || fields[2].isBlank() || !fields[3].contains(" "))
                throw new IllegalArgumentException("invalid local practice deck");
            return new Card(fields[0], fields[1], fields[2], fields[3]);
        }).toList();
        if (deck.stream().map(Card::lesson).distinct().count()<9) throw new IOException("incomplete practice deck");
    }

    private String owner(Authentication auth) {
        String subject = principals.requireUser(auth);
        var jwt = (JwtAuthenticationToken) auth;
        var token = jwt.getToken();
        if (!"PASSED".equals(token.getClaimAsString("adult_gate"))
                || !"GRANTED".equals(token.getClaimAsString("consent_state"))
                || !"ACTIVE".equals(token.getClaimAsString("account_status"))
                || !"phase-1".equals(token.getClaimAsString("phase"))
                || jwt.getAuthorities().stream().noneMatch(a->"PERM_gamification.game.play.self".equals(a.getAuthority())))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "game access denied");
        return subject;
    }

    @GetMapping
    public Map<String,Object> current(Authentication auth) {
        LocalGameRound round = load(owner(auth),false);
        if (round == null || !deckVersion.equals(round.deckVersion())) return Map.of("data", Map.of("state","EMPTY"));
        return Map.of("data", round.view(deck,clock.millis()));
    }

    @PostMapping
    @Transactional
    public Map<?,?> command(Authentication auth, @RequestHeader("Idempotency-Key") String key,
                            @RequestBody Map<String,Object> body) {
        String subject = owner(auth);
        if (!key.matches("[A-Za-z0-9][A-Za-z0-9._:-]{15,127}") || !(body.get("action") instanceof String action))
            throw invalid();
        boolean start = action.equals("START");
        boolean answer = action.equals("ANSWER");
        if (!body.keySet().equals(start ? Set.of("action","gameCode") : answer ? ANSWER : COMMAND)) throw invalid();
        // One lock for all devices of this subject, also on simultaneous first starts.
        jdbc.update("""
                INSERT INTO gamification_feature_state(subject_id,feature_key,version,state_json,updated_at)
                VALUES(?,?,1,'{}',UTC_TIMESTAMP(6)) ON DUPLICATE KEY UPDATE version=version
                """,subject,CURRENT);
        LocalGameRound round = load(subject,true);
        String requestKey = CURRENT + ":" + key;
        String fingerprint = digest(mapper.writeValueAsString(new TreeMap<>(body)));
        var old = jdbc.queryForList("""
                SELECT fingerprint,response_json FROM gamification_idempotency_record
                 WHERE subject_id=? AND idempotency_key=?
                """,subject,requestKey);
        if (!old.isEmpty()) {
            if (!fingerprint.equals(old.getFirst().get("fingerprint"))) throw conflict();
            return mapper.readValue(String.valueOf(old.getFirst().get("response_json")),Map.class);
        }
        long now = clock.millis();
        if (start) {
            if (!(body.get("gameCode") instanceof String code)) throw invalid();
            if (round!=null && round.deckVersion().equals(deckVersion) && !round.over(now)) throw conflict();
            round = LocalGameRound.start("round_" + UUID.randomUUID().toString().replace("-",""),
                    code,deckVersion,random.nextLong(),now);
        } else {
            if (!(body.get("expectedSeq") instanceof Integer seq) || !(body.get("sessionId") instanceof String id)
                    || !id.matches("round_[a-f0-9]{32}") || answer && !(body.get("responseToken") instanceof String))
                throw invalid();
            if (round==null || !round.sessionId().equals(id)) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
            if (round.seq()!=seq || !deckVersion.equals(round.deckVersion())) throw conflict();
            try {
                round = round.move(action, (String)body.get("responseToken"), now, deck);
            } catch (IllegalStateException stale) {
                throw conflict();
            }
        }
        if (round.passed()) {
            var date = Instant.ofEpochMilli(now).atZone(LocalGrowthRules.ZONE).toLocalDate();
            String award = "local-game-award:" + date + ":" + round.gameCode();
            int xp = new CompletionRuleCatalog().localPracticeXp();
            // A game mode earns at most once per local study day. Under the same subject lock
            // this lookup cannot race, even on two application instances.
            var already = jdbc.queryForList("""
                    SELECT version FROM gamification_feature_state WHERE subject_id=? AND feature_key=?
                    """,subject,award);
            if (already.isEmpty()) {
                jdbc.update("""
                        INSERT INTO gamification_feature_state(subject_id,feature_key,version,state_json,updated_at)
                        VALUES(?,?,1,?,UTC_TIMESTAMP(6))
                        """,subject,award,mapper.writeValueAsString(Map.of("sessionId",round.sessionId(),
                        "gameCode",round.gameCode(),"day",date.toString(),"xp",xp,"scope","LOCAL_SYNTHETIC")));
                round = round.awarded(xp);
            }
        }
        jdbc.update("""
                UPDATE gamification_feature_state SET version=version+1,state_json=?,updated_at=UTC_TIMESTAMP(6)
                 WHERE subject_id=? AND feature_key=?
                """,mapper.writeValueAsString(round),subject,CURRENT);
        Map<String,Object> data = round.view(deck,now);
        var response = Map.of("data",data);
        jdbc.update("""
                INSERT INTO gamification_idempotency_record
                    (subject_id,idempotency_key,fingerprint,response_type,response_json,created_at)
                VALUES(?,?,?,'LOCAL_GAME_V1',?,UTC_TIMESTAMP(6))
                """,subject,requestKey,fingerprint,mapper.writeValueAsString(response));
        return response;
    }

    private LocalGameRound load(String subject, boolean lock) {
        var list = jdbc.queryForList("SELECT state_json FROM gamification_feature_state "
                + "WHERE subject_id=? AND feature_key=?" + (lock ? " FOR UPDATE" : ""), String.class, subject,CURRENT);
        if (list.isEmpty() || "{}".equals(list.getFirst())) return null;
        return mapper.readValue(list.getFirst(),LocalGameRound.class);
    }

    private static String digest(String value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
    private static ResponseStatusException invalid() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST,"unsupported game command");
    }
    private static ResponseStatusException conflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT,"round changed, reload");
    }
}
