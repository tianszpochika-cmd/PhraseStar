package com.englishflow.content.domain;

import java.math.BigInteger;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Closed optional {@code gradableQuestions} array for a single owner draft.
 * Absence is not an empty array: callers keep the legacy payload when the key is missing.
 * A present validated array on a new version also stores {@link #SEAL_FIELD}.
 */
public final class GradableQuestions {

    public static final String FIELD = "gradableQuestions";
    /** Private per-version salt. Internal payload key only; callers cannot supply it. */
    public static final String SEAL_FIELD = "readingRuleSeal";
    public static final String SEALED_CODE = "p1.placement.v1";
    public static final String SEALED_OWNER_ID = "p1-placement-bank-v1";

    private static final SecureRandom SEAL_RANDOM = new SecureRandom();
    private static final HexFormat SEAL_HEX = HexFormat.of();
    private static final int SEAL_BYTES = 32;
    /**
     * Same predicate the assessment snapshot uses before any protected snapshot.
     * {@link #mintSeal()} writes this length in lowercase; either hex case matches.
     */
    private static final Pattern STORED_SEAL = Pattern.compile("^[0-9a-fA-F]{64}$");

    private static final BigInteger MAX_ITEM_ID = BigInteger.valueOf(9007199254740991L);
    private static final int MAX_QUESTIONS = 100;
    private static final int MAX_OPTIONS = 8;
    private static final int MAX_STEM = 4096;
    private static final int MAX_LABEL = 512;
    private static final Pattern TOKEN = Pattern.compile("^[a-z][a-z0-9._:-]{0,63}$");
    private static final Set<String> QUESTION_KEYS = Set.of("itemId", "stem", "options", "answerRule", "evidenceBlockId");
    private static final Set<String> OPTION_KEYS = Set.of("optionId", "label");
    private static final Set<String> RULE_KEYS = Set.of("correctOption");

    private GradableQuestions() {
    }

    /** Exact code {@code p1.placement.v1} or resolved {@code ContentId.value()} {@code p1-placement-bank-v1}. */
    public static void rejectSealedOwner(String contentCode, String contentIdValue) {
        if (SEALED_CODE.equals(contentCode) || SEALED_OWNER_ID.equals(contentIdValue)) {
            throw ContentOperationException.badRequest(
                    "GRADABLE_QUESTIONS_SEALED_BANK",
                    "gradableQuestions cannot extend the sealed placement bank");
        }
    }

    public static boolean valid(Object raw) {
        try {
            copy(raw);
            return true;
        } catch (ContentOperationException exception) {
            return false;
        }
    }

    public static boolean isWithheld(String key) {
        return FIELD.equals(key) || SEAL_FIELD.equals(key);
    }

    /**
     * Fresh 256-bit seal. SecureRandom, not a hash of the question, so two to eight
     * known options cannot be reversed and known authoring bytes cannot be guessed through.
     */
    public static String mintSeal() {
        byte[] bytes = new byte[SEAL_BYTES];
        SEAL_RANDOM.nextBytes(bytes);
        return SEAL_HEX.formatHex(bytes);
    }

    /**
     * Private per-version seal required before a protected assessment snapshot.
     * Length is the 64-character hex form of the 256-bit key. A missing value,
     * a non-string, or any other length or alphabet does not match.
     */
    public static boolean isStoredSeal(Object raw) {
        return raw instanceof String text && STORED_SEAL.matcher(text).matches();
    }

    /** Closed copy. Array order and option order are the stored order. */
    public static List<Map<String, Object>> copy(Object raw) {
        if (!(raw instanceof List<?> questions) || questions.isEmpty() || questions.size() > MAX_QUESTIONS) {
            throw invalid();
        }
        Set<Long> itemIds = new LinkedHashSet<>();
        List<Map<String, Object>> copy = new ArrayList<>(questions.size());
        for (Object question : questions) {
            if (!(question instanceof Map<?, ?> map)) {
                throw invalid();
            }
            Map<String, Object> fields = strings(map);
            rejectUnknown(fields, QUESTION_KEYS);
            long itemId = itemId(fields.get("itemId"));
            if (!itemIds.add(itemId)) {
                throw invalid();
            }
            String stem = nonBlank(fields.get("stem"), MAX_STEM);
            if (!(fields.get("options") instanceof List<?> options)
                    || options.size() < 2 || options.size() > MAX_OPTIONS) {
                throw invalid();
            }
            if (!(fields.get("answerRule") instanceof Map<?, ?> ruleMap)) {
                throw invalid();
            }
            Map<String, Object> ruleFields = strings(ruleMap);
            rejectUnknown(ruleFields, RULE_KEYS);
            Set<String> optionIds = new LinkedHashSet<>();
            List<Map<String, Object>> optionCopy = new ArrayList<>(options.size());
            for (Object option : options) {
                if (!(option instanceof Map<?, ?> optionMap)) {
                    throw invalid();
                }
                Map<String, Object> optionFields = strings(optionMap);
                rejectUnknown(optionFields, OPTION_KEYS);
                String optionId = token(optionFields.get("optionId"));
                if (!optionIds.add(optionId)) {
                    throw invalid();
                }
                Map<String, Object> storedOption = new LinkedHashMap<>();
                storedOption.put("optionId", optionId);
                storedOption.put("label", nonBlank(optionFields.get("label"), MAX_LABEL));
                optionCopy.add(Collections.unmodifiableMap(storedOption));
            }
            String correctOption = token(ruleFields.get("correctOption"));
            if (!optionIds.contains(correctOption)) {
                throw invalid();
            }
            Map<String, Object> stored = new LinkedHashMap<>();
            stored.put("itemId", itemId);
            stored.put("stem", stem);
            stored.put("options", Collections.unmodifiableList(optionCopy));
            stored.put("answerRule", Map.of("correctOption", correctOption));
            if (fields.containsKey("evidenceBlockId")) {
                if (!(fields.get("evidenceBlockId") instanceof String id) ||
                        !id.matches("block-([1-9][0-9]{0,3}|10000)")) throw invalid();
                stored.put("evidenceBlockId", id);
            }
            copy.add(Collections.unmodifiableMap(stored));
        }
        return Collections.unmodifiableList(copy);
    }

    /**
     * Same instance when neither private key is present. Otherwise a shallow copy that drops
     * the top-level opt-in and seal, valid or not. Old payloads are not given a seal.
     */
    public static Map<String, Object> omitPrivateField(Map<String, Object> payload) {
        if (payload == null || (!payload.containsKey(FIELD) && !payload.containsKey(SEAL_FIELD))) {
            return payload;
        }
        LinkedHashMap<String, Object> copy = new LinkedHashMap<>(payload);
        copy.remove(FIELD);
        copy.remove(SEAL_FIELD);
        return Collections.unmodifiableMap(copy);
    }

    private static long itemId(Object raw) {
        BigInteger value;
        if (raw instanceof Integer || raw instanceof Long) {
            value = BigInteger.valueOf(((Number) raw).longValue());
        } else if (raw instanceof BigInteger big) {
            value = big;
        } else {
            throw invalid();
        }
        if (value.compareTo(BigInteger.ONE) < 0 || value.compareTo(MAX_ITEM_ID) > 0) {
            throw invalid();
        }
        return value.longValue();
    }

    private static String token(Object raw) {
        if (!(raw instanceof String text) || !TOKEN.matcher(text).matches()) {
            throw invalid();
        }
        return text;
    }

    private static String nonBlank(Object raw, int maxLength) {
        if (!(raw instanceof String text)
                || text.codePointCount(0, text.length()) > maxLength
                || blank(text)) {
            throw invalid();
        }
        return text;
    }

    /** ECMAScript {@code \s}: WhiteSpace plus LineTerminator, matched per code point. */
    private static boolean blank(String text) {
        for (int offset = 0; offset < text.length(); ) {
            int codePoint = text.codePointAt(offset);
            if (!ecmaScriptWhitespace(codePoint)) {
                return false;
            }
            offset += Character.charCount(codePoint);
        }
        return true;
    }

    private static boolean ecmaScriptWhitespace(int codePoint) {
        return switch (codePoint) {
            case 0x0009, 0x000A, 0x000B, 0x000C, 0x000D, 0x0020, 0x00A0, 0x1680,
                    0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF -> true;
            default -> codePoint >= 0x2000 && codePoint <= 0x200A;
        };
    }

    private static void rejectUnknown(Map<String, Object> fields, Set<String> allowed) {
        for (String key : fields.keySet()) {
            if (!allowed.contains(key)) {
                throw invalid();
            }
        }
    }

    private static Map<String, Object> strings(Map<?, ?> raw) {
        LinkedHashMap<String, Object> fields = new LinkedHashMap<>();
        raw.forEach((key, value) -> fields.put(String.valueOf(key), value));
        return fields;
    }

    private static ContentOperationException invalid() {
        return ContentOperationException.badRequest(
                "GRADABLE_QUESTIONS_INVALID", "gradableQuestions is not a closed authoring array");
    }
}
