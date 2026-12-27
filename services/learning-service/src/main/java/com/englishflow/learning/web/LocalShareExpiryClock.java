package com.englishflow.learning.web;

import com.englishflow.learning.application.PlanningInputAssembler;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.time.Instant;
import java.util.Set;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/**
 * L35-01. Local, anonymous share reads only. Never a general Clock.
 * A scoped binding remains readable only in the exact process that issued it.
 * A restart, disabled profile or bad marker can only close the test window.
 */
@Component
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name="learning.local.share.expiry.enabled", havingValue="true")
final class LocalShareExpiryClock {
    private enum Phase { REAL, BEFORE, AT, AFTER }
    private static final String PREFIX = "LOCAL_EXPIRY_V1|";
    private final String instance = PREFIX+UUID.randomUUID().toString().replace("-","")+"|";
    private final Set<String> owners;
    private final Path directory;
    private Phase last = Phase.REAL;
    private boolean closed;
    private Instant observed = Instant.MIN;

    LocalShareExpiryClock(@Value("${learning.local.share.expiry.directory}") String path) {
        directory=Path.of(path).normalize();
        try {
            owners=scope(directory);
            // An old directory is never a clock for a previous process.
            advance();
        } catch (IOException invalid) {
            throw new IllegalArgumentException("invalid local share fixture");
        }
    }

    private static String text(Path file,int limit) throws IOException {
        if (!Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS) || Files.size(file)>limit) throw new IOException();
        return Files.readString(file).trim();
    }

    private static Set<String> scope(Path dir) throws IOException {
        if (!dir.isAbsolute() || dir.getParent()==null || dir.getParent().getFileName()==null
                || !".runtime".equals(dir.getParent().getFileName().toString())
                || !dir.getFileName().toString().matches("local-share-expiry-[0-9a-f]{12}")
                || !Files.isDirectory(dir,LinkOption.NOFOLLOW_LINKS)
                || !Files.isDirectory(dir.getParent(),LinkOption.NOFOLLOW_LINKS)) throw new IOException();
        var hashes=text(dir.resolve("owners.txt"),160).lines().toList();
        if (hashes.size()!=2 || hashes.stream().distinct().count()!=2
                || hashes.stream().anyMatch(v->!v.matches("[0-9a-f]{64}"))) throw new IOException();
        return Set.copyOf(hashes);
    }

    private synchronized Phase advance() {
        if (closed) return Phase.AFTER;
        try {
            if (!owners.equals(scope(directory))) throw new IOException();
            var next=Phase.valueOf(text(directory.resolve("phase.txt"),16));
            if (next.ordinal()<last.ordinal()) throw new IOException();
            last=next;
        } catch (IOException | IllegalArgumentException invalid) {
            closed=true;
            last=Phase.AFTER;
        }
        return last;
    }

    private boolean matches(String tenant,String owner) {
        return "platform".equals(tenant) && owner!=null && owners.contains(PlanningInputAssembler.sha256(owner));
    }

    String bind(String tenant,String owner,String original) {
        if (!matches(tenant,owner)) return original;
        if (advance()!=Phase.REAL || instance.length()+original.length()>160) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,"share test window closed");
        }
        return instance+original;
    }

    /** The stored payload comparison excludes exactly one well-formed,
     * server-generated scope prefix. A replay does not create a new ticket. */
    static boolean sameRequest(String stored,String original) {
        if (original.equals(stored)) return true;
        int start=PREFIX.length();
        return stored!=null && stored.startsWith(PREFIX) && stored.length()==start+33+original.length()
                && stored.substring(start,start+32).matches("[a-f0-9]{32}")
                && stored.charAt(start+32)=='|' && original.equals(stored.substring(start+33));
    }

    static Instant publicTime(LocalShareExpiryClock clock,String tenant,String owner,String binding,
                              Instant real,String expiresAt) {
        if (binding==null || !binding.startsWith(PREFIX)) return real;
        Instant expires=Instant.parse(expiresAt);
        if (clock==null || !binding.startsWith(clock.instance) || !clock.matches(tenant,owner)) return expires;
        return clock.read(real,expires);
    }

    private synchronized Instant read(Instant real,Instant expires) {
        if (real.isAfter(observed)) observed=real;
        var boundary=switch(advance()) {
            case REAL -> observed;
            case BEFORE -> expires.minusNanos(1000);
            case AT -> expires;
            case AFTER -> expires.plusNanos(1000);
        };
        return boundary.isAfter(observed)?boundary:observed;
    }
}
