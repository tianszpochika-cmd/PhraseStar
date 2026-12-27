package com.englishflow.social.web;

import com.englishflow.social.domain.SocialException;
import com.englishflow.social.security.SocialAuthenticationToken;
import com.englishflow.social.security.SocialPrincipal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import static org.junit.jupiter.api.Assertions.*;

class LocalStudyRoomControllerTest {
    private static final String KEY=UUID.randomUUID().toString();
    private static final String LEASE="lease_"+UUID.randomUUID();
    private static final String FOCUS="focus_"+UUID.randomUUID();
    private final LocalStudyRoomController controller = new LocalStudyRoomController(null,new SocialLocalRealController(null));

    @AfterEach
    void clear() { SecurityContextHolder.clearContext(); }

    @Test
    void cannotReachTheReservedRoomThroughGenericRoutes() {
        SocialLocalRealController.ordinaryRoom("room-regular");
        for (String id : List.of("local-study-room-v1","LOCAL-STUDY-ROOM-V1","local-study-room-v1 ","local-study-roóm-v1")) {
            assertThrows(SocialException.class, () -> SocialLocalRealController.ordinaryRoom(id));
        }
    }

    @Test
    void anonymousClassroomRequiresAnEligibleAdultAndPermissions() {
        assertEquals(401,assertThrows(SocialException.class,controller::get).status());
        var granted=Set.of("social.room.read","social.room.member.read");
        var principal=SocialPrincipal.phaseOne("learner","platform",granted);
        var under=Jwt.withTokenValue("synthetic").header("alg","RS256").claim("adult_gate","UNKNOWN").build();
        var adult=Jwt.withTokenValue("synthetic").header("alg","RS256").claim("adult_gate","PASSED").build();
        for (var token:List.of(new SocialAuthenticationToken(principal,under,List.of()),
                SocialAuthenticationToken.fromVerifiedPrincipal(principal),
                new SocialAuthenticationToken(SocialPrincipal.phaseOne("learner","elsewhere",granted),adult,List.of()),
                new SocialAuthenticationToken(SocialPrincipal.phaseOne("learner","platform",Set.of()),adult,List.of()))) {
            SecurityContextHolder.getContext().setAuthentication(token);
            assertEquals(403,assertThrows(SocialException.class,controller::get).status());
        }
        SecurityContextHolder.getContext().setAuthentication(new SocialAuthenticationToken(principal,adult,List.of()));
        assertEquals(403,assertThrows(SocialException.class,
                () -> controller.command(Map.of("action","JOIN","seatIndex",1,"expectedSeatVersion",0),KEY)).status());
    }

    @Test
    void commandShapesRejectStaleTargetsOpenChatScoresAndMissingLeases() {
        var valid=Map.<String,Object>of("action","PRESET","leaseId",LEASE,"leaseVersion",1,"presetCode","CHEER_UP");
        assertEquals("PRESET", LocalStudyRoomController.validate(valid,KEY));
        assertEquals("PAUSE",LocalStudyRoomController.validate(
                Map.of("action","PAUSE","leaseId",LEASE,"leaseVersion",1,"focusId",FOCUS,"expectedFocusVersion",2),KEY));
        for (String field:List.of("targetSeatIndex","text","subjectId","freeText","minutes","xp","elapsedSeconds")) {
            var invalid=new LinkedHashMap<>(valid);
            invalid.put(field,2);
            assertThrows(SocialException.class, () -> LocalStudyRoomController.validate(invalid,KEY));
        }
        List<Map<String,Object>> invalid=List.of(
                Map.of("action","JOIN","seatIndex",21,"expectedSeatVersion",0),
                Map.of("action","START","minutes",1,"leaseId",LEASE,"leaseVersion",1),
                Map.of("action","FINISH","focusId",FOCUS,"expectedFocusVersion",0),
                Map.of("action","HEARTBEAT","leaseId",LEASE,"leaseVersion",-1),
                Map.of("action","PRESET","leaseId",LEASE,"leaseVersion",1,"presetCode","OPEN_CHAT"));
        for (var body:invalid) assertEquals(400,assertThrows(SocialException.class,
                () -> LocalStudyRoomController.validate(body,KEY)).status());
        assertThrows(SocialException.class, () -> LocalStudyRoomController.validate(valid,"short"));
    }
}
