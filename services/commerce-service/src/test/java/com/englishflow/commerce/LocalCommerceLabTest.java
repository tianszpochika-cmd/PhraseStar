package com.englishflow.commerce;

import com.englishflow.commerce.application.CommerceCommands.*;
import com.englishflow.commerce.domain.*;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.function.Executable;
import static com.englishflow.commerce.CommerceTestFixtures.*;
import static org.junit.jupiter.api.Assertions.*;

final class LocalCommerceLabTest {
    private final LocalCommerceLab lab = new LocalCommerceLab(Duration.ofDays(30));
    private final Bundle bundle = lab.owner;

    private static void fails(String code, Executable action) {
        assertEquals(code, assertThrows(CommerceException.class, action).code());
    }

    @Test void membershipIsOwnerScopedAndHasAnExclusiveEndWithoutRenewal() throws Exception {
        assertTrue(lab.membershipAllows(user(), "open-sample"));
        assertFalse(lab.membershipAllows(user(), "vip-sample"));
        assertFalse(lab.membershipAllows(user(), "unregistered"));
        fails("UNAUTHORIZED", () -> lab.membershipAllows(null, "open-sample"));
        String order = bundle.openOrder("order-one", "payment-one");
        var signed = paymentCallback(bundle.sandbox, order, "receipt-one", AMOUNT, "SUCCESS");
        bundle.service.receivePaymentCallback(signed);
        assertFalse(lab.membershipAllows(otherTenantUser(), "vip-sample"));
        bundle.clock.set(NOW.minusNanos(1));
        assertFalse(lab.membershipAllows(user(), "vip-sample"));
        bundle.clock.set(NOW.plus(Duration.ofDays(30)).minusNanos(1));
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var readers = IntStream.range(0, 32)
                    .mapToObj(i -> pool.submit(() -> lab.membershipAllows(user(), "vip-sample"))).toList();
            for (var result : readers) assertTrue(result.get());
        }
        bundle.clock.set(NOW.plus(Duration.ofDays(30)));
        assertFalse(lab.membershipAllows(user(), "vip-sample"));
        assertEquals(1, bundle.service.listOrders(user()).size());
    }

    @Test void priceSnapshotAndSignedReceiptAreRequiredBeforeAccess() {
        var service = bundle.service;
        String order = bundle.openOrder("order-two", "payment-two");
        service.registerSku(staff(), sku(TENANT_A, SKU, 2, AMOUNT + 500, NOW.plusSeconds(5)));
        var paid = paymentCallback(bundle.sandbox, order, "event-2", AMOUNT, "SUCCESS");
        fails("PAYMENT_SIGNATURE_INVALID", () -> service.receivePaymentCallback(new PaymentCallback(
                paid.providerEventId(), order, paid.provider(), AMOUNT, "CNY", paid.payload(), "invalid", "SUCCESS")));
        fails("PAYMENT_AMOUNT_MISMATCH", () -> service.receivePaymentCallback(
                paymentCallback(bundle.sandbox, order, "bad-total", AMOUNT + 500, "SUCCESS")));
        assertFalse(lab.membershipAllows(user(), "vip-sample"));
        assertEquals(OrderStatus.PAYMENT_PENDING, service.getOrder(user(), order).status());
        assertEquals(AMOUNT, service.getOrder(user(), order).amountMinor());
        assertEquals(OrderStatus.PAID, service.receivePaymentCallback(paid).orderStatus());
        assertTrue(service.receivePaymentCallback(paid).replayed());
        fails("PAYMENT_CALLBACK_REPLAY_CONFLICT", () -> service.receivePaymentCallback(
                paymentCallback(bundle.sandbox, order, "event-2", AMOUNT, "FAILED")));
        assertEquals(1, service.listEntitlements(user()).size());
        fails("FORBIDDEN", () -> service.reconcileOrder(user(), order));
        assertFalse(service.reconcileOrder(staff(), order).repairRequired());
    }

    @Test void anOrderWithoutAnAttemptOrAlreadyCancelledCannotBeSettled() {
        var service = bundle.service;
        String id = service.createOrder(user(), new CreateOrder(SKU), "order-three").orderId();
        var callback = paymentCallback(bundle.sandbox, id, "event-3", AMOUNT, "SUCCESS");
        fails("PAYMENT_ATTEMPT_NOT_PENDING", () -> service.receivePaymentCallback(callback));
        var paid = service.startPayment(user(), new StartPayment(id, PaymentProvider.SANDBOX), "payment-three");
        assertEquals(PaymentAttemptStatus.PENDING, paid.status());
        service.cancelOrder(user(), id, "cancel-three");
        fails("PAYMENT_ATTEMPT_NOT_PENDING", () -> service.receivePaymentCallback(callback));
        assertFalse(lab.membershipAllows(user(), "vip-sample"));
    }

    @Test void recoverLostReceiptAndRetryFailedRefundWithoutDuplicatingRightsOrCharges() {
        var service = bundle.service;
        String id = bundle.openOrder("order-four", "payment-four");
        assertFalse(lab.membershipAllows(user(), "vip-sample"));
        var recovery = service.recoverPayment(user(), id, "recover-four");
        assertEquals(recovery.attemptId(), service.recoverPayment(user(), id, "recover-four").attemptId());
        var paid = paymentCallback(bundle.sandbox, id, "paid-4", AMOUNT, "SUCCESS");
        service.receivePaymentCallback(paid);
        var rejected = service.requestRefund(user(), new RequestRefund(id, "TEST"), "refund-first");
        var failed = refundCallback(bundle.sandbox, rejected.refundId(), "rf-failed", AMOUNT, "FAILED");
        assertEquals(OrderStatus.REFUND_FAILED, service.receiveRefundCallback(failed).orderStatus());
        assertTrue(lab.membershipAllows(user(), "vip-sample"));
        assertTrue(service.reconcileOrder(staff(), id).repairRequired());
        var retry = service.requestRefund(user(), new RequestRefund(id, "RETRY"), "refund-retry");
        fails("REFUND_AMOUNT_MISMATCH", () -> service.receiveRefundCallback(
                refundCallback(bundle.sandbox, retry.refundId(), "rf-amount", AMOUNT - 1, "SUCCESS")));
        var success = refundCallback(bundle.sandbox, retry.refundId(), "rf-recovered", AMOUNT, "SUCCESS");
        assertEquals(OrderStatus.REFUNDED, service.receiveRefundCallback(success).orderStatus());
        assertTrue(service.receiveRefundCallback(success).replayed());
        assertTrue(service.receivePaymentCallback(paid).replayed());
        assertFalse(lab.membershipAllows(user(), "vip-sample"));
        var check = service.reconcileOrder(staff(), id);
        assertEquals("MATCH", check.state());
        assertEquals(AMOUNT, check.paidAmountMinor());
        assertEquals(AMOUNT, check.refundedAmountMinor());
    }

    @Test void activationBatchIsSingleDeliveryScopedExpiringAndMasked() {
        var expiry = NOW.plusSeconds(90);
        String batch = "batch-code";
        fails("FORBIDDEN", () -> lab.issue(user(), batch, 2, expiry));
        var issued = lab.issue(staff(), batch, 2, expiry);
        assertEquals(issued, lab.issue(staff(), batch, 2, expiry));
        fails("BATCH_KEY_REUSED", () -> lab.issue(staff(), batch, 3, expiry));
        fails("FORBIDDEN", () -> lab.summary(user(), batch));
        fails("BATCH_MISSING", () -> lab.summary(CommercePrincipal.staff(TENANT_B, "finance", "commerce:activation:write"), batch));
        String first = lab.distribute(staff(), batch, 0);
        String second = lab.distribute(staff(), batch, 1);
        fails("CODE_NOT_DISTRIBUTABLE", () -> lab.distribute(staff(), batch, 0));
        var command = new RedeemActivationCode(first);
        var redeemed = bundle.service.redeemActivationCode(user(), command, "redeem-once");
        var replay = bundle.service.redeemActivationCode(user(), command, "redeem-once");
        assertTrue(replay.replayed());
        assertEquals(redeemed.entitlementId(), replay.entitlementId());
        lab.revokeAvailable(staff(), batch);
        lab.revokeAvailable(staff(), batch);
        assertEquals(List.of(ActivationCodeStatus.REDEEMED, ActivationCodeStatus.REVOKED),
                lab.summary(staff(), batch).stream().map(LocalCommerceLab.CodeSummary::state).toList());
        fails("ACTIVATION_CODE_UNAVAILABLE", () ->
                bundle.service.redeemActivationCode(user(), new RedeemActivationCode(second), "redeem-second"));
        lab.issue(staff(), "expire-batch", 1, expiry);
        bundle.clock.set(expiry);
        assertEquals(ActivationCodeStatus.EXPIRED, lab.summary(staff(), "expire-batch").getFirst().state());
        String evidence = issued.toString() + bundle.audit.records() + bundle.outbox.events();
        assertFalse(evidence.contains(first) || evidence.contains(second));
    }

    @Test void racingTwelveLearnersOnOneCodeIssuesOneEntitlement() throws Exception {
        String batch = "concurrent";
        lab.issue(staff(), batch, 1, NOW.plusSeconds(60));
        var claim = new RedeemActivationCode(lab.distribute(staff(), batch, 0));
        var ready = new CountDownLatch(12);
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var attempts = IntStream.range(0, 12).mapToObj(index -> pool.submit(() -> {
                var learner = CommercePrincipal.user(TENANT_A, "learner-" + index,
                        "commerce:activation:redeem", "commerce:entitlement:read");
                ready.countDown();
                ready.await();
                try {
                    bundle.service.redeemActivationCode(learner, claim, "race-key-" + index);
                } catch (CommerceException rejected) {
                    assertEquals("ACTIVATION_CODE_UNAVAILABLE", rejected.code());
                }
                return bundle.service.listEntitlements(learner).size();
            })).toList();
            int winners = 0;
            for (var attempt : attempts) winners += attempt.get();
            assertEquals(1, winners);
        }
        assertEquals(1, bundle.outbox.events().stream()
                .filter(event -> event.eventType().equals("commerce.entitlement.activated")).count());
    }
}
