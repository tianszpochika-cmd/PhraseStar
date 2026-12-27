// Generated with the local wire records. No endpoint registration.
package com.englishflow.notification.localreview;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.HexFormat;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.server.ResponseStatusException;

public record LocalReviewChannel(String run, String topic, String alias) {
    private static final HttpClient HTTP = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3))
            .followRedirects(HttpClient.Redirect.NEVER).build();

    public static LocalReviewChannel resolve(String directory, String owner) {
        try {
            Path root = Path.of(directory).normalize();
            if (!root.isAbsolute() || !".runtime".equals(root.getParent().getFileName().toString())
                    || !root.getFileName().toString().matches("curriculum-clock-[a-f0-9]{12}")
                    || !Files.isDirectory(root, LinkOption.NOFOLLOW_LINKS)
                    || !Files.isDirectory(root.getParent(), LinkOption.NOFOLLOW_LINKS)
                    || !"D0,D1,D7".equals(read(root,"repair-only.txt"))) throw new IllegalArgumentException();
            String run = read(root,"transport.txt");
            var owners = read(root,"owners.txt").lines().toList();
            if (!run.matches("[a-f0-9]{16}") || owners.size()!=2 || owners.get(0).equals(owners.get(1))
                    || !owners.stream().allMatch(s -> s.matches("[a-f0-9]{64}"))) throw new IllegalArgumentException();
            int slot = owners.indexOf(digest(owner));
            if (slot<0) throw new ResponseStatusException(HttpStatus.FORBIDDEN);
            // The broker sees the alias, never the account identifier.
            String key = digest(run + "|" + owner);
            UUID alias = new UUID(Long.parseUnsignedLong(key.substring(0,16),16),
                    Long.parseUnsignedLong(key.substring(16,32),16));
            return new LocalReviewChannel(run,"local.phrasestar.reminders." + run + "." + slot,alias.toString());
        } catch (ResponseStatusException error) { throw error; }
        catch (Exception invalid) { throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,"invalid reminder run"); }
    }

    private static String read(Path root, String file) throws java.io.IOException {
        Path source = root.resolve(file);
        if (!Files.isRegularFile(source,LinkOption.NOFOLLOW_LINKS) || Files.size(source)>180) throw new java.io.IOException();
        return Files.readString(source).trim();
    }
    public static String digest(String text) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }
    public static String post(JwtAuthenticationToken user, String path, String json) {
        String url = switch (path) {
            case "authorization" -> "http://127.0.0.1:18093/internal/v1/notifications/local-review/authorization";
            case "recheck", "publish" -> "http://127.0.0.1:18090/internal/v1/learning/local-review/" + path;
            default -> throw new IllegalArgumentException();
        };
        try {
            var request = HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(12))
                    .header("Authorization","Bearer " + user.getToken().getTokenValue())
                    .header("Content-Type","application/json").header("Idempotency-Key","reminder-" + digest(json))
                    .POST(HttpRequest.BodyPublishers.ofString(json)).build();
            var response = HTTP.send(request,HttpResponse.BodyHandlers.ofString());
            if (response.statusCode()==401 || response.statusCode()==403) {
                throw new ResponseStatusException(HttpStatus.valueOf(response.statusCode()));
            }
            if (response.statusCode()!=200) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
            return response.body();
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        } catch (java.io.IOException failed) { throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE); }
    }
}
