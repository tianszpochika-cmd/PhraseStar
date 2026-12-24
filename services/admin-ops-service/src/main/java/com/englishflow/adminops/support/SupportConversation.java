package com.englishflow.adminops.support;

import java.util.List;

/** A ticket with its messages, for its requester or for support staff. */
public record SupportConversation(
        SupportTicketView ticket, java.time.Instant createdAt, boolean canReply, List<SupportMessage> messages) {

    public SupportConversation {
        messages = List.copyOf(messages);
    }
}
