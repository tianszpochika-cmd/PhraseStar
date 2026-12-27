package com.englishflow.notification.unit;

import com.englishflow.notification.adapter.memory.*;
import com.englishflow.notification.application.*;
import com.englishflow.notification.domain.*;

import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.time.*;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

/** L29. Trusted template only, with a synthetic destination and no real external transport. */
class LocalSupportReplyTest {
    private static final Instant NOW = Instant.parse("2026-12-26T04:00:00Z");
    private static final NotificationChannel CHANNEL = NotificationChannel.IN_APP;
    private final NotificationPrincipalContext recipient =
            NotificationPrincipalContext.authenticated("platform", "fixture-owner", "fixture-device");
    private final NotificationPrincipalContext writer =
            NotificationPrincipalContext.trustedService("platform", "fixture-support-consumer");
    private final RequestMetadata metadata = new RequestMetadata("fixture-request", "fixture-trace");
    private final InMemoryNotificationSubscriptionStore subscriptions = new InMemoryNotificationSubscriptionStore();
    private final InMemoryNotificationTemplateStore templates = new InMemoryNotificationTemplateStore();

    private NotificationApplicationService service() {
        var consents = new InMemoryNotificationConsentStore();
        consents.setConsent("platform", recipient.principalId(), CHANNEL, true);
        templates.saveTemplate(new NotificationTemplate("support.reply", "v1", "zh-CN",
                "工单状态更新", "客服已回复，请在工单中查看。", NotificationTemplate.TemplateStatus.ACTIVE, NOW));
        var service = new NotificationApplicationService(new InMemoryNotificationFactStore(),
                new InMemoryWorkflowPort(), new InMemoryDeliveryTransport(), new InMemoryOutboxEventPort(),
                new InMemoryNotificationIdGenerator(), new NotificationAccessPolicy(),
                Clock.fixed(NOW, ZoneOffset.UTC), 3, Duration.ofSeconds(30),
                new InMemoryNotificationAuditEventStore(), consents, subscriptions, templates);
        service.updatePreference(recipient, new UpdatePreferenceCommand("SYSTEM", NotificationCategory.SYSTEM,
                CHANNEL, true, "zh-CN", 1, NotificationDndWindow.parse("23:00", "08:00"),
                NotificationFrequencyPolicy.IMMEDIATE, 0), new IdempotencyKey("fixture-preference"), metadata);
        return service;
    }

    private static String reference() throws Exception {
        String run = System.getenv("PHRASESTAR_LOCAL_SUPPORT_RUN");
        if (run == null) return "a".repeat(64); // Standalone unit test without the cross-process fixture.
        Path file = Path.of(System.getProperty("java.io.tmpdir"), "phrasestar-support-" + UUID.fromString(run), "reply.sha256");
        assertTrue(Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS));
        assertEquals(64, Files.size(file));
        String ref = Files.readString(file);
        assertTrue(ref.matches("[0-9a-f]{64}"));
        return ref;
    }

    private static TemplateNotificationCommand reply(String ref) {
        return new TemplateNotificationCommand("SYSTEM", CHANNEL, "support.reply", "v1", "zh-CN",
                Map.of("replyRef", ref), "fixture.v1", NOW);
    }

    @Test void onlyTheTrustedConsumerCanQueueOneGenericReplyForTheSyntheticOwner() throws Exception {
        var service = service();
        String ref = reference();
        var key = new IdempotencyKey("support." + ref);
        var command = reply(ref);
        assertThrows(NotificationDomainException.class, () -> service.queueTrusted(recipient,
                "platform", recipient.principalId(), command, key, metadata));
        assertThrows(NotificationDomainException.class, () -> service.queueTrusted(writer,
                "other", recipient.principalId(), command, key, metadata));
        var message = service.queueTrusted(writer, "platform", recipient.principalId(), command, key, metadata);
        var repeated = service.queueTrusted(writer, "platform", recipient.principalId(), command, key, metadata);
        assertEquals(message.messageId(), repeated.messageId());
        assertTrue(message.templateOnly());
        assertEquals("support.reply", message.safeBody());
        assertEquals(Map.of("replyRef", ref), message.structuredAttributes());
        assertEquals(1, service.messages(recipient, 10).size());
        assertTrue(service.messages(NotificationPrincipalContext.authenticated("platform", "other", "device"), 10).isEmpty());
        var deliveryKey = new IdempotencyKey("deliver." + ref);
        for (int i = 0; i < 2; i++) {
            var result = service.deliver(recipient, message.messageId(), deliveryKey, metadata);
            assertEquals(DeliveryStatus.DELIVERED, result.attempt().status());
        }
        assertEquals(1, service.deliveryAttempts(recipient, message.messageId()).size());
    }

    @Test void revocationBeforeTransportCancelsDelivery() throws Exception {
        var service = service();
        String ref = reference();
        var message = service.queueTrusted(writer, "platform", recipient.principalId(), reply(ref),
                new IdempotencyKey("support." + ref), metadata);
        subscriptions.saveSubscription(new NotificationSubscription("platform", recipient.principalId(),
                "SYSTEM", CHANNEL, false, 1, NOW));
        assertEquals(DeliveryStatus.CANCELLED, service.deliver(recipient, message.messageId(),
                new IdempotencyKey("cancel." + ref), metadata).attempt().status());
    }
}
