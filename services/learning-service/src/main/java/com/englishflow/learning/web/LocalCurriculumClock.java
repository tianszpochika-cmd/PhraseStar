package com.englishflow.learning.web;

import com.englishflow.learning.application.PlanningInputAssembler;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;

import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** Each loopback test advances learning days for exactly two pre-registered
 * synthetic owners. No clock input is accepted from an HTTP request, JWT
 * extension, browser, or database row. IAM sessions and system clocks stay real. */
final class LocalCurriculumClock {
    private final Clock base;
    private final Set<String> owners;
    private final Path offset;
    private final long pausedSeconds;
    private final String realControl;
    private final AtomicInteger last = new AtomicInteger();
    private final LocalCurriculumClock next;

    private LocalCurriculumClock(Clock base, Set<String> owners, Path offset, LocalCurriculumClock next) {
        this(base, owners, offset, next, 0, null);
    }

    private LocalCurriculumClock(Clock base, Set<String> owners, Path offset, LocalCurriculumClock next,
                                 long pausedSeconds, String realControl) {
        this.base = base;
        this.owners = owners;
        this.offset = offset;
        this.next = next;
        this.pausedSeconds = pausedSeconds;
        this.realControl = realControl;
    }

    static boolean local(Environment env) {
        return env.acceptsProfiles(Profiles.of("local-real & !prod & !production"))
                && env.getProperty("content.curriculum.local.enabled", Boolean.class, false);
    }

    static LocalCurriculumClock configure(Clock base, Environment env) {
        if (!local(env)) return new LocalCurriculumClock(base, Set.of(), null, null);
        LocalCurriculumClock runs = null;
        if (env.getProperty("learning.local.repair.delay.enabled", Boolean.class, false)
                && env.getProperty("learning.repair.clock.enabled", Boolean.class, false)) {
            runs = directory(base, env.getRequiredProperty("learning.repair.clock.directory"), null,
                    env.getProperty("local.review.srs.enabled", Boolean.class, false));
        }
        if (env.getProperty("learning.extended.clock.enabled", Boolean.class, false)) {
            runs = directory(base, env.getRequiredProperty("learning.extended.clock.directory"), runs,false);
        }
        return env.getProperty("learning.curriculum.clock.enabled", Boolean.class, false)
                ? directory(base, env.getRequiredProperty("learning.curriculum.clock.directory"), runs,false)
                : new LocalCurriculumClock(base, Set.of(), null, runs);
    }

    private static LocalCurriculumClock directory(Clock base, String directory, LocalCurriculumClock runs,boolean withControl) {
        Path root = Path.of(directory).normalize();
        if (!root.isAbsolute() || root.getParent() == null || root.getParent().getFileName() == null
                || !".runtime".equals(root.getParent().getFileName().toString())
                || !root.getFileName().toString().matches("curriculum-clock-[a-f0-9]{12}")
                || !Files.isDirectory(root.getParent(), LinkOption.NOFOLLOW_LINKS)
                || !Files.isDirectory(root, LinkOption.NOFOLLOW_LINKS)) throw new IllegalArgumentException("invalid local clock path");
        try {
            var hashes = lines(root.resolve("owners.txt"), 160).lines().toList();
            if (hashes.size() != 2 || hashes.stream().distinct().count() != 2
                    || hashes.stream().anyMatch(hash -> !hash.matches("[a-f0-9]{64}"))) throw new IOException();
            // Only a separately provisioned SRS run may leave the first of
            // its two owners on wall time. Keep both in overlap detection.
            String control=null;
            Path marker=root.resolve("srs-real-control.txt");
            if (withControl) {
                String nonce=lines(root.resolve("transport.txt"),20);
                if(!nonce.matches("[a-f0-9]{16}") || !"D0,D1,D7".equals(lines(root.resolve("repair-only.txt"),16))
                        || !lines(marker,68).equals(PlanningInputAssembler.sha256(
                                "srs-control-v1|"+nonce+"|"+hashes.get(0)+"|"+hashes.get(1)))) throw new IOException();
                control=hashes.getFirst();
            } else if (!Files.notExists(marker,LinkOption.NOFOLLOW_LINKS)) throw new IOException();
            for (var other = runs; other != null; other = other.next) {
                if (!java.util.Collections.disjoint(hashes, other.owners)
                        || Files.isSameFile(root, other.offset.getParent())
                        || Files.isSameFile(root.resolve("day.txt"), other.offset)) {
                    throw new IllegalArgumentException("clock runs require separate directories and owners");
                }
            }
            // A controlled run interrupted by a reboot can span a real midnight.
            // Read the accumulated downtime once, only for this fixture pair.
            Path pauseFile = root.resolve("paused-seconds.txt");
            long paused = 0;
            if (!Files.notExists(pauseFile, LinkOption.NOFOLLOW_LINKS)) {
                String text = lines(pauseFile, 12);
                if (!text.matches("0|[1-9][0-9]{0,6}")) throw new IOException();
                paused = Long.parseLong(text);
            }
            var clock = new LocalCurriculumClock(base, Set.copyOf(hashes), root.resolve("day.txt"), runs, paused,control);
            if (paused > Duration.ofDays(clock.offsetDays()).toSeconds()) {
                throw new IllegalArgumentException("pause exceeds simulated learning time");
            }
            return clock;
        } catch (IOException invalid) {
            throw new IllegalArgumentException("invalid local clock owner allowlist");
        }
    }

    private static String lines(Path path, long max) throws IOException {
        if (!Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS) || Files.size(path) > max) throw new IOException();
        return Files.readString(path).trim();
    }

    private int offsetDays() {
        try {
            String text = lines(offset, 8);
            if (!text.matches("0|[1-9]|[1-8][0-9]")) throw new IOException();
            int days = Integer.parseInt(text);
            if (last.accumulateAndGet(days, Math::max) > days) throw new IOException();
            return days;
        } catch (IOException invalid) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "local curriculum clock unavailable");
        }
    }

    Instant now(String subject) {
        Instant now = base.instant();
        if (realControl!=null && realControl.equals(PlanningInputAssembler.sha256(subject))) return now;
        if (offset != null && owners.contains(PlanningInputAssembler.sha256(subject))) {
            return now.plus(offsetDays(), ChronoUnit.DAYS).minusSeconds(pausedSeconds);
        }
        return next == null ? now : next.now(subject);
    }
}
