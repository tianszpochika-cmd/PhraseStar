package com.englishflow.learning.adapter.http;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

/** Resolve a pin using the same content owner check the signed-in reader sees. Never cache authorization. */
@Component
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name = "learning.persistence.mode", havingValue = "jdbc")
@ConditionalOnProperty(name = "learning.local.reading.enabled", havingValue = "true")
public class LocalReadingContent {
    private final String prefix;
    private final ObjectMapper mapper;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build();

    public LocalReadingContent(@Value("${learning.ports.content-base-url}") String url, ObjectMapper mapper) {
        if (!url.matches("http://127[.]0[.]0[.]1:[1-9][0-9]{1,4}/?")) {
            throw new IllegalArgumentException("Local reading requires a registered loopback content service");
        }
        prefix = url.replaceFirst("/$", "") + "/internal/v1/content/learner/";
        this.mapper = mapper;
    }

    public record Article(String title, String level, Set<String> blocks) {}

    public Optional<Article> find(String token, long article, long version) {
        return read(token, "reading/articles/" + article).flatMap(page -> validate(page, article, version));
    }

    public void requireVocabulary(String token, String id) {
        if (!id.matches("lv_[0-9a-f]{32}")) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        var page = read(token, "lexicon/search?vocabularyId=" + id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
        if (!(page.get("items") instanceof List<?> items) || !(page.get("revision") instanceof Number revision)
                || revision.longValue()<1 || !Integer.valueOf(items.size()).equals(page.get("total"))) throw unavailable();
        if(items.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        if(items.size()!=1 || !(items.getFirst() instanceof Map<?,?> item)
                || !id.equals(item.get("vocabularyId")))throw unavailable();
    }

    private Optional<Map<?, ?>> read(String token, String path) {
        var request = HttpRequest.newBuilder(URI.create(prefix + path))
                .header("Authorization", "Bearer " + token).timeout(Duration.ofSeconds(4)).GET().build();
        try {
            var response = http.send(request, HttpResponse.BodyHandlers.ofString());
            switch (response.statusCode()) {
                case 404, 410 -> { return Optional.empty(); }
                case 401, 403, 429 -> throw new ResponseStatusException(HttpStatus.valueOf(response.statusCode()));
                case 200 -> {
                    var envelope = mapper.readValue(response.body(), Map.class);
                    if (envelope == null || !(envelope.get("data") instanceof Map<?, ?> data)) throw unavailable();
                    return Optional.of(data);
                }
                default -> throw unavailable();
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw unavailable();
        } catch (IOException | tools.jackson.core.JacksonException invalid) {
            throw unavailable();
        }
    }

    static Optional<Article> validate(Object raw, long article, long version) {
        if (!(raw instanceof Map<?, ?> page) || !Long.toString(article).equals(String.valueOf(page.get("articleId")))
                || !(page.get("contentVersionId") instanceof Number active)
                || !(page.get("practiceRef") instanceof Map<?, ?> ref)
                || !active.toString().equals(String.valueOf(ref.get("contentVersionId")))) throw unavailable();
        if (!Long.toString(version).equals(active.toString()) || !(ref.get("contentCode") instanceof String code)
                || !code.matches("lab[.]practice[.]workbook[.][abc][12][.][1-9][0-9]?")
                || "REVOKED".equals(page.get("rightsStatus"))) return Optional.empty();
        if (!(page.get("title") instanceof String title) || title.isBlank()
                || !(page.get("cefrLevel") instanceof String level) || !level.matches("[ABC][12]")
                || !(page.get("blocks") instanceof List<?> blocks) || blocks.isEmpty()) throw unavailable();
        Set<String> ids = new HashSet<>();
        for (Object block : blocks) {
            if (!(block instanceof Map<?, ?> map) || !(map.get("blockId") instanceof String id)
                    || !id.equals("block-" + (ids.size() + 1)) || !ids.add(id)) throw unavailable();
        }
        return Optional.of(new Article(title, level, Set.copyOf(ids)));
    }

    private static ResponseStatusException unavailable() {
        return new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "reading authorization unavailable");
    }
}
