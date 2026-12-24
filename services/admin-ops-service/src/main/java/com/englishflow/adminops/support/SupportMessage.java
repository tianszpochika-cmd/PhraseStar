package com.englishflow.adminops.support;

import com.englishflow.adminops.domain.AdminOpsException;
import java.time.Instant;

/** One text message on a ticket (ADR-0034). The body is for the requester and support staff only. */
public record SupportMessage(String messageId, Author author, String body, Instant createdAt) {

    public static final int MAX_LENGTH = 2000;

    public enum Author { LEARNER, SUPPORT_AGENT }

    /** Trims the text and refuses anything that is empty, too long or not plain text. */
    public static String text(String value) {
        String text = value == null ? "" : value.replace("\r\n", "\n").strip();
        if (text.isEmpty() || text.length() > MAX_LENGTH
                || text.chars().anyMatch(c -> Character.isISOControl(c) && c != '\n' && c != '\t')) {
            throw AdminOpsException.invalid(
                    "SUPPORT_MESSAGE_INVALID", "message must be plain text of 1 to " + MAX_LENGTH + " characters");
        }
        return text;
    }

    /** Keeps the body out of logs and exception messages. */
    @Override
    public String toString() {
        return "SupportMessage[" + messageId + ", " + author + "]";
    }
}
