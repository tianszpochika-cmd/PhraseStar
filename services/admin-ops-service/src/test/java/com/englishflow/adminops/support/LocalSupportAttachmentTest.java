package com.englishflow.adminops.support;

import com.englishflow.adminops.adapter.memory.*;
import com.englishflow.adminops.domain.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.MessageDigest;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

/** L29 exercises a detached test media owner without changing ADR-0034 text grants or storage. */
class LocalSupportAttachmentTest {
    private static final Instant NOW = Instant.parse("2026-12-26T04:00:00Z");
    private static final Clock CLOCK = Clock.fixed(NOW, ZoneOffset.UTC);
    private static final String QUESTION = "网页在测试窗口中显示异常";
    private static final String REPLY = "请在测试窗口刷新";
    private final InMemoryAuditTrail audit = new InMemoryAuditTrail();
    private final InMemoryMediaObjectAuthorization grants = new InMemoryMediaObjectAuthorization();
    private final SupportTicketService service = new SupportTicketService(CLOCK, Duration.ofHours(24),
            new InMemoryDomainCommandPort(), audit, new InMemoryIdempotencyLedger(),
            new ConfirmationService(CLOCK, Duration.ofMinutes(5)), grants, new InMemorySupportTicketStore());
    private final AdminPrincipal learner = AdminPrincipal.user("fixture-owner", "platform", AdminPermission.SUPPORT_TICKET_CREATE);
    private final AdminPrincipal agent = AdminPrincipal.user("fixture-agent", "platform",
            AdminPermission.SUPPORT_TICKET_READ, AdminPermission.SUPPORT_TICKET_MANAGE);
    private final String ticket = service.createText(learner, TicketCategory.TECHNICAL, QUESTION,
            "fixture-support-key-0001", null).ticket().ticketId();

    /** A single marked fixture is the entire scan allowlist. No real files or scanner are accepted. */
    private final class MediaFixture {
        final byte[] sample = "synthetic diagnostic example".getBytes(StandardCharsets.UTF_8);
        private final Map<String, byte[]> bytes = new HashMap<>();
        private final Map<String, String> tickets = new HashMap<>();
        private final Map<String, MediaObjectRef> approved = new HashMap<>();
        private final Map<UUID, Download> handles = new HashMap<>();
        private record Download(String tenant, String subject, String ticket, MediaObjectRef ref, Instant until) { }

        MediaObjectRef stage(AdminPrincipal submitter, String id, String mime, byte[] data) {
            var conversation = service.conversation(submitter, id, false);
            if (!submitter.hasPermission(AdminPermission.SUPPORT_TICKET_CREATE) || !conversation.canReply())
                throw new IllegalStateException("Ticket is not writable");
            var ref = new MediaObjectRef("asset_" + UUID.randomUUID(), "1", "SUPPORT", mime, data.length);
            if (!mime.equals("text/plain") || data.length == 0) throw new IllegalArgumentException("Unsupported sample");
            bytes.put(ref.objectRef(), data.clone());
            tickets.put(ref.objectRef(), id);
            return ref;
        }

        void scan(MediaObjectRef ref) {
            if (!Arrays.equals(sample, bytes.get(ref.objectRef()))) {
                revoke(ref);
                throw new IllegalArgumentException("Not the synthetic fixture");
            }
            approved.put(ref.objectRef(), ref);
            grants.grant(learner.tenantId(), learner.subjectId(), ref);
            grants.grant(agent.tenantId(), agent.subjectId(), ref);
        }

        void check(AdminPrincipal reader, boolean staff, String id, MediaObjectRef ref) {
            var current = service.conversation(reader, id, staff);
            if (current.ticket().state() == TicketState.CLOSED || !id.equals(tickets.get(ref.objectRef()))
                    || !ref.equals(approved.get(ref.objectRef()))) throw new IllegalStateException("Unreadable attachment");
            grants.requireReadable(reader, ref);
        }

        UUID grant(AdminPrincipal reader, boolean staff, String id, MediaObjectRef ref) {
            check(reader, staff, id, ref);
            UUID handle = UUID.randomUUID();
            handles.put(handle, new Download(reader.tenantId(), reader.subjectId(), id, ref, NOW.plusSeconds(60)));
            return handle;
        }

        byte[] download(AdminPrincipal actor, boolean staff, UUID handle, Instant now) {
            Download row = handles.get(handle);
            if (row == null || !row.tenant().equals(actor.tenantId()) || !row.subject().equals(actor.subjectId())
                    || !now.isBefore(row.until())) throw new IllegalStateException("No usable download grant");
            check(actor, staff, row.ticket(), row.ref());
            handles.remove(handle);
            return bytes.get(row.ref().objectRef()).clone();
        }

        void revoke(MediaObjectRef ref) {
            approved.remove(ref.objectRef());
            tickets.remove(ref.objectRef());
            handles.values().removeIf(row -> row.ref().equals(ref));
            byte[] payload = bytes.remove(ref.objectRef());
            if (payload != null) Arrays.fill(payload, (byte) 0);
        }
    }

    @Test void onlyCleanTypedSamplesAreAdmittedAndNothingEntersTheTextOwner() {
        var media = new MediaFixture();
        assertThrows(AdminOpsException.class, () -> new MediaObjectRef("asset_synthetic", "1", "SUPPORT",
                "text/plain", 50L * 1024 * 1024 + 1));
        assertThrows(AdminOpsException.class, () -> media.stage(learner, ticket, "application/octet-stream", media.sample));
        assertThrows(IllegalArgumentException.class, () -> media.stage(learner, ticket, "image/jpeg", media.sample));
        assertThrows(IllegalArgumentException.class, () -> media.stage(learner, ticket, "text/plain", new byte[0]));
        var bad = media.stage(learner, ticket, "text/plain", new byte[]{0, 1, 2});
        assertThrows(IllegalArgumentException.class, () -> media.scan(bad));
        assertThrows(IllegalStateException.class, () -> media.grant(learner, false, ticket, bad));
        var ref = media.stage(learner, ticket, "text/plain", media.sample);
        assertThrows(IllegalStateException.class, () -> media.grant(learner, false, ticket, ref));
        media.scan(ref);
        var forged = new MediaObjectRef(ref.objectRef(), "2", "SUPPORT", "text/plain", ref.sizeBytes());
        assertThrows(IllegalStateException.class, () -> media.grant(agent, true, ticket, forged));
        String other = service.createText(learner, TicketCategory.TECHNICAL, QUESTION,
                "fixture-support-key-0002", null).ticket().ticketId();
        assertThrows(IllegalStateException.class, () -> media.grant(agent, true, other, ref));
        assertTrue(service.detail(learner, ticket, false).attachments().isEmpty());
        assertFalse(audit.snapshot().toString().contains(new String(media.sample, StandardCharsets.UTF_8)));
    }

    @Test void recheckTicketAndDownloadPermissionsAfterExpiryRevocationOrClosure() {
        var media = new MediaFixture();
        var ref = media.stage(learner, ticket, "text/plain", media.sample);
        media.scan(ref);
        var grant = media.grant(agent, true, ticket, ref);
        for (var foreign : List.of(
                AdminPrincipal.user("other", "platform", AdminPermission.SUPPORT_TICKET_CREATE),
                AdminPrincipal.user(learner.subjectId(), "staging", AdminPermission.SUPPORT_TICKET_CREATE))) {
            assertThrows(AdminOpsException.class, () -> media.grant(foreign, false, ticket, ref));
            assertThrows(IllegalStateException.class, () -> media.download(foreign, false, grant, NOW));
        }
        var noLongerStaff = AdminPrincipal.user(agent.subjectId(), agent.tenantId());
        assertThrows(AdminOpsException.class, () -> media.download(noLongerStaff, true, grant, NOW));
        assertArrayEquals(media.sample, media.download(agent, true, grant, NOW));
        assertThrows(IllegalStateException.class, () -> media.download(agent, true, grant, NOW));
        var expiry = media.grant(learner, false, ticket, ref);
        assertThrows(IllegalStateException.class, () -> media.download(learner, false, expiry, NOW.plusSeconds(60)));
        var pending = media.grant(learner, false, ticket, ref);
        media.revoke(ref);
        assertThrows(IllegalStateException.class, () -> media.download(learner, false, pending, NOW));
        var next = media.stage(learner, ticket, "text/plain", media.sample);
        media.scan(next);
        var afterClose = media.grant(learner, false, ticket, next);
        service.reply(agent, ticket, true, REPLY, "fixture-support-reply", null);
        for (var action : List.of(SupportAction.RESOLVE, SupportAction.CLOSE)) {
            service.transition(agent, ticket, action, "fixture-support-" + action,
                    service.prepareTransition(agent, ticket, action).token(), null);
        }
        assertThrows(IllegalStateException.class, () -> media.download(learner, false, afterClose, NOW));
        assertThrows(IllegalStateException.class, () -> media.stage(learner, ticket, "text/plain", media.sample));
        assertEquals(2, service.conversation(learner, ticket, false).messages().size());
    }

    @Test void repeatedStaffReplyProducesOneBodyFreeNotificationReference() throws Exception {
        var original = service.reply(agent, ticket, true, REPLY, "fixture-support-reply", null);
        var repeated = service.reply(agent, ticket, true, REPLY, "fixture-support-reply", null);
        assertEquals(2, repeated.messages().size());
        var message = original.messages().getLast();
        assertEquals(SupportMessage.Author.SUPPORT_AGENT, message.author());
        assertEquals(message.messageId(), repeated.messages().getLast().messageId());
        assertFalse(audit.snapshot().toString().contains(REPLY));
        String run = System.getenv("PHRASESTAR_LOCAL_SUPPORT_RUN");
        if (run != null) {
            Path dir = Path.of(System.getProperty("java.io.tmpdir"), "phrasestar-support-" + UUID.fromString(run));
            assertTrue(Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS));
            String ref = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(
                    (ticket + ":" + message.messageId()).getBytes(StandardCharsets.UTF_8)));
            Files.writeString(dir.resolve("reply.sha256"), ref, StandardOpenOption.CREATE_NEW);
        }
    }
}
