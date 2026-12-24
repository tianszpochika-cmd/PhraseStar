package com.englishflow.adminops.adapter.memory;

import com.englishflow.adminops.support.SupportMessage;
import com.englishflow.adminops.support.SupportTicketRecord;
import com.englishflow.adminops.support.SupportTicketStore;
import com.englishflow.adminops.domain.AdminOpsException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/** Test/development store used only outside the local-real profile. */
public final class InMemorySupportTicketStore implements SupportTicketStore {

    private final Map<String, SupportTicketRecord> tickets = new LinkedHashMap<>();
    private final Map<String, List<SupportMessage>> messages = new LinkedHashMap<>();

    @Override
    public synchronized void create(SupportTicketRecord ticket) {
        tickets.put(ticket.ticketId(), ticket);
    }

    @Override
    public synchronized void createWithMessage(SupportTicketRecord ticket, SupportMessage message) {
        create(ticket);
        messages.computeIfAbsent(ticket.ticketId(), id -> new ArrayList<>()).add(message);
    }

    @Override
    public synchronized void append(SupportTicketRecord ticket, long expectedVersion, SupportMessage message) {
        update(ticket, expectedVersion);
        messages.computeIfAbsent(ticket.ticketId(), id -> new ArrayList<>()).add(message);
    }

    @Override
    public synchronized List<SupportMessage> messages(String tenantId, String ticketId) {
        return find(tenantId, ticketId).isEmpty() ? List.of() : List.copyOf(messages.getOrDefault(ticketId, List.of()));
    }

    @Override
    public synchronized List<SupportTicketRecord> list(
            String tenantId, boolean includeAll, String requesterSubjectId) {
        return tickets.values().stream()
                .filter(ticket -> tenantId.equals(ticket.tenantId()))
                .filter(ticket -> includeAll || requesterSubjectId.equals(ticket.requesterSubjectId()))
                .toList();
    }

    @Override
    public synchronized Optional<SupportTicketRecord> find(String tenantId, String ticketId) {
        return Optional.ofNullable(tickets.get(ticketId))
                .filter(ticket -> tenantId.equals(ticket.tenantId()));
    }

    @Override
    public synchronized void update(SupportTicketRecord ticket, long expectedVersion) {
        SupportTicketRecord current = tickets.get(ticket.ticketId());
        if (current == null || !ticket.tenantId().equals(current.tenantId())
                || current.version() != expectedVersion) {
            throw AdminOpsException.conflict("SUPPORT_VERSION_CONFLICT", "ticket changed; reload before retrying");
        }
        tickets.put(ticket.ticketId(), ticket);
    }
}
