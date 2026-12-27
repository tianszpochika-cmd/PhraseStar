package com.englishflow.content.web;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.regex.Pattern;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

/** Enrichment is evaluated only after successful current-version B3 authorization. */
@Component
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name = "content.persistence.mode", havingValue = "jdbc")
@ConditionalOnProperty(name = "content.local.reading.enabled", havingValue = "true")
final class LocalReadingAssets {
    private static final Pattern TOKEN = Pattern.compile("[A-Za-z]+(?:['’-][A-Za-z]+)*");
    private final Optional<PublishedLexicon> lexicon;
    private final Map<String, Note> notes;
    record Note(String blockId, String digest, int start, int end, String explanation) {}

    LocalReadingAssets(Optional<PublishedLexicon> lexicon, ObjectMapper mapper) throws IOException {
        this.lexicon = lexicon;
        try (var stream = new ClassPathResource("local-reading-notes.json").getInputStream()) {
            notes = mapper.readValue(stream, new tools.jackson.core.type.TypeReference<Map<String, Note>>() {});
        }
    }

    private static String code(Map<String, Object> article) {
        return article.get("practiceRef") instanceof Map<?, ?> ref ? String.valueOf(ref.get("contentCode")) : "";
    }

    static boolean workbook(Map<String, Object> article) {
        return code(article).matches("lab[.]practice[.]workbook[.][abc][12][.][1-9][0-9]?");
    }

    Map<String, Object> lookup(Map<String, Object> article, String token) {
        if (!workbook(article) || !TOKEN.matcher(token).matches() || token.length() > 128
                || !(article.get("blocks") instanceof List<?> blocks)
                || blocks.stream().noneMatch(block -> block instanceof Map<?, ?> map && map.get("text") instanceof String text
                        && TOKEN.matcher(text).results().anyMatch(match -> match.group().equalsIgnoreCase(token)))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "word does not occur in the published article");
        }
        var dictionary = lexicon.orElseThrow(() -> new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE));
        Map<String, Object> word = dictionary.lookup(token)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "no exact published lemma"));
        return Map.of("contentVersionId", article.get("contentVersionId"), "tokenId", token, "lemma", word.get("word"),
                "partOfSpeech", word.get("partOfSpeech"), "meaningCn", word.get("meaningCn"),
                "exampleText", word.get("example"), "exampleTranslation", word.get("exampleTranslation"),
                "vocabularyId", word.get("vocabularyId"));
    }

    Map<String, Object> annotate(Map<String, Object> article) {
        if (!workbook(article) || !(article.get("blocks") instanceof List<?> blocks)) return article;
        var note = notes.get(code(article));
        if (note == null) return article;
        var annotated = new ArrayList<Object>();
        for (Object raw : blocks) {
            if (raw instanceof Map<?, ?> block && note.blockId().equals(block.get("blockId"))
                    && block.get("text") instanceof String text && note.digest().equals(digest(text))
                    && note.start() >= 0 && note.start() < note.end() && note.end() <= text.length()) {
                var copy = new LinkedHashMap<Object, Object>(block);
                copy.put("sentenceNotes", List.of(Map.of("quote", text.substring(note.start(), note.end()),
                        "explanation", note.explanation())));
                annotated.add(copy);
            } else {
                annotated.add(raw);
            }
        }
        var result = new LinkedHashMap<>(article);
        result.put("blocks", annotated);
        return result;
    }

    private static String digest(String text) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
