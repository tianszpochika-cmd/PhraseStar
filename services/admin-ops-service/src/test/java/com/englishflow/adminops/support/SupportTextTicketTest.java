package com.englishflow.adminops.support;

import com.englishflow.adminops.adapter.memory.InMemoryAuditTrail;
import com.englishflow.adminops.adapter.memory.InMemoryDomainCommandPort;
import com.englishflow.adminops.adapter.memory.InMemoryIdempotencyLedger;
import com.englishflow.adminops.adapter.memory.InMemoryMediaObjectAuthorization;
import com.englishflow.adminops.adapter.memory.InMemorySupportTicketStore;
import com.englishflow.adminops.domain.AdminOpsException;
import com.englishflow.adminops.domain.AdminPermission;
import com.englishflow.adminops.domain.AdminPrincipal;
import com.englishflow.adminops.domain.ConfirmationService;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** ADR-0034 (T74): text goes from the learner to support and back, and to nobody else. */
class SupportTextTicketTest {

    private static final Clock CLOCK = Clock.fixed(Instant.parse("2026-12-24T00:00:00Z"), ZoneOffset.UTC);
    private static final String QUESTION = "听力播放到一半就停了";
    private final InMemoryAuditTrail audit = new InMemoryAuditTrail();
    private final InMemoryIdempotencyLedger idempotency = new InMemoryIdempotencyLedger();
    private final SupportTicketService service = new SupportTicketService(CLOCK, Duration.ofHours(24),
            new InMemoryDomainCommandPort(), audit, idempotency,
            new ConfirmationService(CLOCK, Duration.ofMinutes(5)), new InMemoryMediaObjectAuthorization(),
            new InMemorySupportTicketStore());
    private final AdminPrincipal learner = learner("learner-1", "tenant-1");
    private final AdminPrincipal staff = AdminPrincipal.user("support-1", "tenant-1",
            AdminPermission.SUPPORT_TICKET_READ, AdminPermission.SUPPORT_TICKET_MANAGE);
    private int keys;

    @Test
    void questionReplyAndFollowUpReachBothSides() {
        String id = ask().ticket().ticketId();
        assertThat(service.conversation(staff, id, true).messages()).extracting(SupportMessage::body)
                .containsExactly(QUESTION);

        SupportConversation replied = service.reply(staff, id, true, "请更新到最新版本", key(), "trace-2");
        assertThat(replied.ticket().state()).isEqualTo(TicketState.IN_PROGRESS);
        service.transition(staff, id, SupportAction.WAIT_CUSTOMER, key(), null, "trace-3");

        SupportConversation answered = service.reply(learner, id, false, "更新后好了", key(), "trace-4");
        assertThat(answered.ticket().state()).isEqualTo(TicketState.IN_PROGRESS);
        assertThat(answered.messages()).extracting(SupportMessage::author).containsExactly(
                SupportMessage.Author.LEARNER, SupportMessage.Author.SUPPORT_AGENT, SupportMessage.Author.LEARNER);
    }

    @Test
    void othersSeeTheSameAnswerAsForAMissingTicket() {
        String id = ask().ticket().ticketId();
        for (AdminPrincipal other : new AdminPrincipal[] {learner("learner-2", "tenant-1"), learner("learner-1", "tenant-2"), staff}) {
            refused(() -> service.conversation(other, id, false), 404, "SUPPORT_TICKET_NOT_FOUND");
        }
        refused(() -> service.reply(learner("learner-2", "tenant-1"), id, false, "x", key(), null), 404, "SUPPORT_TICKET_NOT_FOUND");
        refused(() -> service.conversation(learner, id, true), 403, "ADMIN_PERMISSION_DENIED");
        refused(() -> service.reply(learner, id, true, "x", key(), null), 403, "ADMIN_PERMISSION_DENIED");
    }

    @Test
    void resolvedReopensWhenTheLearnerWritesAndClosedStaysClosed() {
        String id = ask().ticket().ticketId();
        service.reply(staff, id, true, "已处理", key(), null);
        confirm(id, SupportAction.RESOLVE);
        refused(() -> service.reply(staff, id, true, "x", key(), null), 409, "SUPPORT_TICKET_CLOSED");
        assertThat(service.reply(learner, id, false, "还是不行", key(), null).ticket().state()).isEqualTo(TicketState.IN_PROGRESS);
        confirm(id, SupportAction.RESOLVE);
        confirm(id, SupportAction.CLOSE);
        assertThat(service.conversation(learner, id, false).canReply()).isFalse();
        refused(() -> service.reply(learner, id, false, "x", key(), null), 409, "SUPPORT_TICKET_CLOSED");
    }

    @Test
    void aRepeatedRequestAddsNothingAndAReusedKeyIsRefused() {
        SupportConversation first = service.createText(learner, TicketCategory.TECHNICAL, QUESTION, "same-key-0001", null);
        SupportConversation again = service.createText(learner, TicketCategory.TECHNICAL, QUESTION, "same-key-0001", null);
        assertThat(again.ticket().ticketId()).isEqualTo(first.ticket().ticketId());
        String id = first.ticket().ticketId();
        service.reply(learner, id, false, "补充", "same-key-0002", null);
        assertThat(service.reply(learner, id, false, "补充", "same-key-0002", null).messages()).hasSize(2);
        refused(() -> service.reply(learner, id, false, "别的", "same-key-0002", null), 409, "SUPPORT_IDEMPOTENCY_KEY_REUSED");
    }

    @Test
    void onlyPlainTextOfReasonableLengthIsAccepted() {
        for (String bad : new String[] {null, "  \n", "a".repeat(2001), "a\u0000b"}) {
            refused(() -> service.createText(learner, TicketCategory.TECHNICAL, bad, key(), null), 400, "SUPPORT_MESSAGE_INVALID");
        }
        assertThat(service.createText(learner, TicketCategory.TECHNICAL, " 第一行\r\n第二行 ", key(), null)
                .messages().getFirst().body()).isEqualTo("第一行\n第二行");
    }

    @Test
    void theTextStaysOutOfAuditIdempotencyAndToString() {
        SupportConversation asked = service.createText(learner, TicketCategory.TECHNICAL, QUESTION, "quiet-key-0001", null);
        assertThat(audit.snapshot().toString()).doesNotContain(QUESTION);
        assertThat(idempotency.find("tenant-1:learner-1:create", "quiet-key-0001").orElseThrow().toString())
                .contains(asked.ticket().ticketId()).doesNotContain(QUESTION);
        assertThat(asked.toString()).doesNotContain(QUESTION);
    }

    private SupportConversation ask() {
        return service.createText(learner, TicketCategory.TECHNICAL, QUESTION, key(), "trace-1");
    }

    private void confirm(String id, SupportAction action) {
        service.transition(staff, id, action, key(), service.prepareTransition(staff, id, action).token(), null);
    }

    private String key() {
        return "text-ticket-key-" + ++keys;
    }

    private static AdminPrincipal learner(String subject, String tenant) {
        return AdminPrincipal.user(subject, tenant, AdminPermission.SUPPORT_TICKET_CREATE);
    }

    private static void refused(Runnable action, int status, String code) {
        assertThatThrownBy(action::run).isInstanceOfSatisfying(AdminOpsException.class, error -> {
            assertThat(error.status()).isEqualTo(status);
            assertThat(error.code()).isEqualTo(code);
        });
    }
}
