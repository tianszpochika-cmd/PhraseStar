package com.englishflow.learning.web;

import com.englishflow.learning.application.PlanningInputAssembler;
import com.englishflow.learning.domain.RepairAvailability;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.web.server.ResponseStatusException;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class LocalCurriculumClockTest {
    @Test
    void srsControlIsAnExplicitBoundPairAndCannotBeSwapped(@TempDir Path tmp) throws IOException {
        var folder=Files.createDirectories(tmp.resolve(".runtime/curriculum-clock-010101010101"));
        var first=PlanningInputAssembler.sha256("control");
        var second=PlanningInputAssembler.sha256("advanced");
        var nonce="aabbccddeeff0011";
        Files.writeString(folder.resolve("owners.txt"),first+"\n"+second);
        Files.writeString(folder.resolve("day.txt"),"8");
        Files.writeString(folder.resolve("repair-only.txt"),"D0,D1,D7");
        Files.writeString(folder.resolve("transport.txt"),nonce);
        var env=new MockEnvironment().withProperty("content.curriculum.local.enabled","true")
                .withProperty("learning.local.repair.delay.enabled","true")
                .withProperty("learning.repair.clock.enabled","true")
                .withProperty("learning.repair.clock.directory",folder.toString())
                .withProperty("local.review.srs.enabled","true");
        env.setActiveProfiles("local-real");
        assertThrows(IllegalArgumentException.class,()->LocalCurriculumClock.configure(BASE,env));
        Files.writeString(folder.resolve("srs-real-control.txt"),
                PlanningInputAssembler.sha256("srs-control-v1|"+nonce+"|"+first+"|"+second));
        var clock=LocalCurriculumClock.configure(BASE,env);
        assertEquals(BASE.instant(),clock.now("control"));
        assertEquals(BASE.instant(),clock.now("ordinary"));
        assertEquals(BASE.instant().plus(8,ChronoUnit.DAYS),clock.now("advanced"));
        Files.writeString(folder.resolve("owners.txt"),second+"\n"+first);
        assertThrows(IllegalArgumentException.class,()->LocalCurriculumClock.configure(BASE,env));
        env.setProperty("learning.repair.clock.enabled","false");
        assertEquals(BASE.instant(),LocalCurriculumClock.configure(BASE,env).now("advanced"));
    }
    private static final Clock BASE = Clock.fixed(Instant.parse("2026-01-01T06:00:00Z"), ZoneOffset.UTC);

    @Test
    void aProductionProfileOrDisabledGateNeverUsesTheFile() {
        var env = new MockEnvironment()
                .withProperty("content.curriculum.local.enabled", "true")
                .withProperty("learning.curriculum.clock.enabled", "true");
        env.setActiveProfiles("local-real", "production");
        assertFalse(LocalCurriculumClock.local(env));
        assertEquals(BASE.instant(), LocalCurriculumClock.configure(BASE, env).now("one"));
        env.setActiveProfiles("local-real");
        env.setProperty("learning.curriculum.clock.enabled", "false");
        assertTrue(LocalCurriculumClock.local(env));
        assertEquals(BASE.instant(), LocalCurriculumClock.configure(BASE, env).now("one"));
    }

    @Test
    void clockHonoursOnlyTwoStartupOwnersAndANondecreasingBoundedDay(@TempDir Path tmp) throws IOException {
        Path directory = Files.createDirectories(tmp.resolve(".runtime/curriculum-clock-000012345678"));
        Path offset = directory.resolve("day.txt");
        Path owners = directory.resolve("owners.txt");
        Files.writeString(offset, "0");
        Files.writeString(owners, PlanningInputAssembler.sha256("one") + "\n" + PlanningInputAssembler.sha256("two"));
        var env = new MockEnvironment()
                .withProperty("content.curriculum.local.enabled", "true")
                .withProperty("learning.curriculum.clock.enabled", "true")
                .withProperty("learning.curriculum.clock.directory", directory.toString());
        env.setActiveProfiles("local-real");
        var clock = LocalCurriculumClock.configure(BASE, env);
        assertEquals(BASE.instant(), clock.now("one"));
        Files.writeString(offset, "89");
        Files.writeString(owners, PlanningInputAssembler.sha256("other"));
        assertEquals(BASE.instant(), clock.now("other"));
        assertEquals(BASE.instant().plus(89, ChronoUnit.DAYS), clock.now("two"));
        Files.writeString(offset, "88");
        assertThrows(ResponseStatusException.class, () -> clock.now("one"));
        Files.writeString(offset, "90");
        assertThrows(ResponseStatusException.class, () -> clock.now("two"));
        assertThrows(IllegalArgumentException.class, () -> LocalCurriculumClock.configure(BASE, env));
    }

    @Test
    void rebootDoesNotSkipAnUnfinishedDayOrShiftOtherOwners(@TempDir Path tmp) throws IOException {
        Path directory = Files.createDirectories(tmp.resolve(".runtime/curriculum-clock-000012345678"));
        Files.writeString(directory.resolve("owners.txt"),
                PlanningInputAssembler.sha256("one") + "\n" + PlanningInputAssembler.sha256("two"));
        Files.writeString(directory.resolve("day.txt"), "77");
        var pause = directory.resolve("paused-seconds.txt");
        var env = new MockEnvironment().withProperty("content.curriculum.local.enabled", "true")
                .withProperty("learning.extended.clock.enabled", "true")
                .withProperty("learning.extended.clock.directory", directory.toString());
        env.setActiveProfiles("local-real");
        for (String invalid : List.of("", "-1", "5.0", "01", "6652801", "9999999999")) {
            Files.writeString(pause, invalid);
            assertThrows(IllegalArgumentException.class, () -> LocalCurriculumClock.configure(BASE, env));
        }
        Files.writeString(pause, "59400\n");
        var base = Clock.fixed(Instant.parse("2026-12-27T02:40:00Z"), ZoneOffset.UTC);
        var clock = LocalCurriculumClock.configure(base, env);
        Files.writeString(pause, "0");
        assertEquals(base.instant(), clock.now("other"));
        assertEquals(Instant.parse("2027-03-13T10:10:00Z"), clock.now("one"));
        Files.writeString(directory.resolve("day.txt"), "78");
        assertEquals(Instant.parse("2027-03-14T10:10:00Z"), clock.now("two"));
        env.setActiveProfiles("production");
        assertEquals(base.instant(), LocalCurriculumClock.configure(base, env).now("one"));
    }

    @Test
    void twoClockRunsRequireDistinctOwnersAndIndependentOffsets(@TempDir Path tmp) throws IOException {
        Path study = Files.createDirectories(tmp.resolve(".runtime/curriculum-clock-111111111111"));
        Path repair = Files.createDirectories(tmp.resolve(".runtime/curriculum-clock-222222222222"));
        for (var folder : List.of(study, repair)) {
            Files.writeString(folder.resolve("owners.txt"),
                    PlanningInputAssembler.sha256("first") + "\n" + PlanningInputAssembler.sha256("second"));
            Files.writeString(folder.resolve("day.txt"), folder.equals(study) ? "14" : "2");
        }
        var env = new MockEnvironment().withProperty("content.curriculum.local.enabled", "true")
                .withProperty("learning.curriculum.clock.enabled", "true")
                .withProperty("learning.curriculum.clock.directory", study.toString())
                .withProperty("learning.local.repair.delay.enabled", "true")
                .withProperty("learning.repair.clock.enabled", "true")
                .withProperty("learning.repair.clock.directory", repair.toString());
        env.setActiveProfiles("local-real");
        assertThrows(IllegalArgumentException.class, () -> LocalCurriculumClock.configure(BASE, env));
        Files.writeString(repair.resolve("owners.txt"),
                PlanningInputAssembler.sha256("third") + "\n" + PlanningInputAssembler.sha256("fourth"));
        var clock = LocalCurriculumClock.configure(BASE, env);
        assertEquals(BASE.instant().plus(14, ChronoUnit.DAYS), clock.now("first"));
        assertEquals(BASE.instant().plus(2, ChronoUnit.DAYS), clock.now("third"));
        assertEquals(BASE.instant(), clock.now("fifth"));
        Files.writeString(repair.resolve("day.txt"), "9");
        assertEquals(BASE.instant().plus(9, ChronoUnit.DAYS), clock.now("fourth"));
        assertEquals(BASE.instant().plus(14, ChronoUnit.DAYS), clock.now("second"));
    }

    @Test
    void thirdAllowlistRequiresExplicitOptInAndCannotOverlapEitherRun(@TempDir Path tmp) throws IOException {
        var env = new MockEnvironment().withProperty("content.curriculum.local.enabled", "true")
                .withProperty("learning.local.repair.delay.enabled", "true");
        env.setActiveProfiles("local-real");
        var names = List.of("curriculum","extended","repair");
        for (int i = 0; i < names.size(); i++) {
            String key = names.get(i);
            var dir = Files.createDirectories(tmp.resolve(".runtime/curriculum-clock-" + String.valueOf(i + 1).repeat(12)));
            Files.writeString(dir.resolve("owners.txt"), PlanningInputAssembler.sha256(key+"1")
                    + "\n" + PlanningInputAssembler.sha256(key+"2"));
            Files.writeString(dir.resolve("day.txt"), String.valueOf(i + 1));
            env.setProperty("learning." + key + ".clock.directory", dir.toString());
            env.setProperty("learning." + key + ".clock.enabled", String.valueOf(!key.equals("extended")));
        }
        assertEquals(BASE.instant(), LocalCurriculumClock.configure(BASE, env).now("extended1"));
        env.setProperty("learning.extended.clock.enabled", "true");
        var clock = LocalCurriculumClock.configure(BASE, env);
        for (int i=0; i<names.size(); i++) {
            assertEquals(BASE.instant().plus(i+1, ChronoUnit.DAYS), clock.now(names.get(i)+"1"));
        }
        for (String source : List.of("repair", "curriculum")) {
            env.setProperty("learning.extended.clock.directory", env.getRequiredProperty("learning."+source+".clock.directory"));
            assertThrows(IllegalArgumentException.class, () -> LocalCurriculumClock.configure(BASE, env));
        }
        env.setActiveProfiles("local-real","prod");
        assertEquals(BASE.instant(), LocalCurriculumClock.configure(BASE, env).now("extended1"));
    }

    @Test
    void curriculumPinIsIndependentFromPlacementButNotFromTheExactQuestionAndVersion() {
        var seed = Map.of("itemId", 61000101, "itemCode", "lab.practice.one.skill.1",
                "level", "A1", "dimension", "VOCABULARY", "displayOrder", 1,
                "hasRepairVariant", true, "practiceRef", Map.of("contentCode", "lab.practice.one",
                        "contentVersionId", 988, "questionItemId", "61000101"));
        var bank = Map.of("bankCode", "P1_PLACEMENT_V1", "contentVersionId", 720000,
                "contentEpoch", 2, "contentStateVersion", 2, "items", List.of(), "curriculumItems", List.of(seed));
        assertEquals(988, CurriculumPractice.parse(bank, 720000, 2).getFirst().version());
        assertThrows(ResponseStatusException.class, () -> CurriculumPractice.parse(bank, 720001, 2));
        assertThrows(ResponseStatusException.class, () -> CurriculumPractice.parse(bank, 720000, 1));
        var repair = RepairAvailability.fromAssessment(List.of(Map.of("itemId", 61000101,
                "sourceAttemptId", "exact", "scoreBucket", "ZERO", "contentVersionId", 988,
                "contentCode", "lab.practice.one"), Map.of("itemId", 61000101, "sourceAttemptId", "old",
                "scoreBucket", "ZERO", "contentVersionId", 987, "contentCode", "lab.practice.one")));
        assertEquals("AVAILABLE", repair.match(bank).status("61000101", "exact"));
        assertEquals("CHECK_PUBLISHED", repair.match(bank).status("61000101", "old"));
    }
}
