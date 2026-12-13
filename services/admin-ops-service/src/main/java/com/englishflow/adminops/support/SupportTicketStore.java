package com.englishflow.adminops.support;

import java.util.List;
import java.util.Optional;

/** Owner boundary for admin-ops support tickets. */
public interface SupportTicketStore {

    void create(SupportTicketRecord ticket);

    List<SupportTicketRecord> list(String tenantId, boolean includeAll, String requesterSubjectId);

    default List<SupportTicketRecord> page(String tenant, boolean all, String subject,
            SupportTicketRecord after, int limit) {
        var order = java.util.Comparator.comparing(SupportTicketRecord::createdAt)
                .thenComparing(SupportTicketRecord::ticketId).reversed();
        return list(tenant, all, subject).stream()
                .filter(record -> after == null || order.compare(record, after) > 0)
                .sorted(order).limit(limit).toList();
    }

    Optional<SupportTicketRecord> find(String tenantId, String ticketId);

    /** Compare-and-swap prevents two operators from overwriting the same ticket version. */
    void update(SupportTicketRecord ticket, long expectedVersion);
}
