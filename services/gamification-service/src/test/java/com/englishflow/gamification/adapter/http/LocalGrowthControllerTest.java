package com.englishflow.gamification.adapter.http;

import com.englishflow.gamification.application.GamificationAccessPolicy;
import com.englishflow.gamification.domain.GamificationDomainException;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;

class LocalGrowthControllerTest {
    // Invalid requests must terminate before touching storage.
    private final LocalGrowthController controller = new LocalGrowthController(null, null,
            new GamificationPrincipalResolver(new GamificationAccessPolicy()));

    private JwtAuthenticationToken auth(String tenant, String consent, boolean play) {
        var jwt = Jwt.withTokenValue("synthetic").header("alg","RS256").subject("synthetic-owner")
                .claim("tenant_id",tenant).claim("permissions",List.of("gamification.read"))
                .claim("adult_gate","PASSED").claim("account_status","ACTIVE")
                .claim("phase","phase-1").claim("consent_state",consent).build();
        return new JwtAuthenticationToken(jwt,play
                ? List.of(new SimpleGrantedAuthority("PERM_gamification.game.play.self")) : List.of());
    }

    @Test
    void ownershipAndEligibilityAreCheckedForEveryOperation() {
        assertThrows(GamificationDomainException.class, () -> controller.current(null));
        assertThrows(GamificationDomainException.class, () -> controller.current(auth("other","GRANTED",true)));
        for (var actor : List.of(auth("platform","UNKNOWN",true),auth("platform","GRANTED",false))) {
            assertEquals(HttpStatus.FORBIDDEN, assertThrows(ResponseStatusException.class,
                    () -> controller.current(actor)).getStatusCode());
            assertEquals(HttpStatus.FORBIDDEN, assertThrows(ResponseStatusException.class,
                    () -> controller.update(actor,UUID.randomUUID().toString(),Map.of())).getStatusCode());
        }
    }

    @Test
    void clientCannotSetTheScoreChooseAnAliasOrReverseAnotherSubjectsReward() {
        var actor = auth("platform","GRANTED",true);
        List<Map<String,Object>> cases = List.of(
                Map.of("action","JOIN","expectedRevision",0,"alias","custom"),
                Map.of("action","REVOKE","expectedRevision",0,"awardId","test","subject","other"),
                Map.of("action","EQUIP","expectedRevision",0,"item","PILOT","xp",90),
                Map.of("action","LEAVE","expectedRevision",-1),
                Map.of("action","DECORATE","expectedRevision",0),
                Map.of("action","MINT","expectedRevision",0));
        for (var body : cases) assertEquals(HttpStatus.BAD_REQUEST, assertThrows(ResponseStatusException.class,
                () -> controller.update(actor,UUID.randomUUID().toString(),body)).getStatusCode());
    }
}
