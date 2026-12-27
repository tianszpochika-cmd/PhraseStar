package com.englishflow.adminops.support;

/** The caller has already checked the ticket in its own schema. An unavailable owner never grants access. */
@FunctionalInterface
public interface LocalTicketMedia {
    String exchange(String operation,String objectId,String ticketId,String requester,String text);
}
