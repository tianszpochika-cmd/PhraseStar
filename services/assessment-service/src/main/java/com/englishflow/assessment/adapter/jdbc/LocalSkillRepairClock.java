package com.englishflow.assessment.adapter.jdbc;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.util.HexFormat;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;

import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** L27-02 local replay. Not an application Clock bean. Only progression reads and
 * accepted REPAIR commands consult this allowlist. Exam timers remain real. */
final class LocalSkillRepairClock {
    private final Set<String> owners;
    private final Path directory;
    private final AtomicInteger last = new AtomicInteger();

    private LocalSkillRepairClock(Set<String> owners, Path directory) {
        this.owners = owners;
        this.directory = directory;
    }

    static LocalSkillRepairClock configure(Environment env) {
        if (env == null || !env.acceptsProfiles(Profiles.of("local-real & !prod & !production"))
                || !env.getProperty("assessment.local.skills.enabled", Boolean.class, false)
                || !env.getProperty("assessment.local.skill.repair.clock.enabled", Boolean.class, false)) {
            return new LocalSkillRepairClock(Set.of(), null);
        }
        Path dir = Path.of(env.getRequiredProperty("assessment.local.skill.repair.clock.directory")).normalize();
        try {
            var clock = new LocalSkillRepairClock(allowlist(dir), dir);
            clock.days();
            return clock;
        } catch (IOException invalid) {
            throw new IllegalArgumentException("invalid skill repair clock");
        }
    }

    private static String text(Path file, int limit) throws IOException {
        if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) || Files.size(file)>limit) throw new IOException();
        return Files.readString(file).trim();
    }

    private static Set<String> allowlist(Path dir) throws IOException {
        if (!dir.isAbsolute() || dir.getParent()==null || dir.getParent().getFileName()==null
                || !".runtime".equals(dir.getParent().getFileName().toString())
                || !dir.getFileName().toString().matches("local-skill-repair-[a-f0-9]{12}")
                || !Files.isDirectory(dir.getParent(),LinkOption.NOFOLLOW_LINKS)
                || !Files.isDirectory(dir,LinkOption.NOFOLLOW_LINKS)) throw new IOException();
        var owners = text(dir.resolve("owners.txt"),160).lines().toList();
        if (owners.size()!=2 || owners.stream().distinct().count()!=2
                || owners.stream().anyMatch(owner -> !owner.matches("[a-f0-9]{64}"))) throw new IOException();
        return Set.copyOf(owners);
    }

    private int days() throws IOException {
        String offset = text(directory.resolve("day.txt"),8);
        if (!offset.matches("[0-9]")) throw new IOException();
        int value = Integer.parseInt(offset);
        if (last.accumulateAndGet(value, Math::max)>value) throw new IOException();
        return value;
    }

    boolean includes(String subject) {
        if (owners.isEmpty()) return false;
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(subject.getBytes(StandardCharsets.UTF_8));
            return owners.contains(HexFormat.of().formatHex(hash));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    long now(String subject, long realMillis) {
        if (!includes(subject)) return realMillis;
        try {
            if (!owners.equals(allowlist(directory))) throw new IOException();
            return Math.addExact(realMillis, Duration.ofDays(days()).toMillis());
        } catch (IOException invalid) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "skill repair clock unavailable");
        }
    }
}
