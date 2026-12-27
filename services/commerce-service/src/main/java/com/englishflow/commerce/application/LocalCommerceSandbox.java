package com.englishflow.commerce.application;

import com.englishflow.commerce.adapter.jdbc.JdbcCommerceStore;
import com.englishflow.commerce.adapter.memory.HmacPaymentSignatureVerifier;
import com.englishflow.commerce.adapter.memory.SandboxPaymentProvider;
import com.englishflow.commerce.application.CommerceCommands.*;
import com.englishflow.commerce.application.ports.*;
import com.englishflow.commerce.application.security.CommerceAccessPolicy;
import com.englishflow.commerce.domain.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Self-contained sandbox for synthetic IAM principals. The public commerce bean and its closed
 * payment gate are not reused as a settlement channel. The local instance uses only the existing
 * in-process provider, instantiated with an ephemeral key; no browser can send a callback.
 */
@Component
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name = {"commerce.local.sandbox.enabled","commerce.security.resource-server-enabled"}, havingValue = "true")
public final class LocalCommerceSandbox {
    static final String SCOPE = "platform-local-sandbox";
    static final String SKU = "LAB-VIP-30D";
    private static final String VIP = "LOCAL_VIP_30D";
    private static final String RECEIPT = "local.sandbox.v1";
    private static final long AMOUNT = 990L;
    private static final String CURRENCY = "CNY";
    private static final PaymentProvider CHANNEL = PaymentProvider.SANDBOX;
    private final JdbcTemplate jdbc;
    private final TransactionTemplate transactions;
    private final CommerceStore store;
    private final CommerceClock clock;
    private final IdempotencyPort receipts;
    private final AuditPort audit;
    private final CommerceApplicationService commerce;
    private final SandboxPaymentProvider provider;

    public LocalCommerceSandbox(JdbcTemplate jdbc, IdempotencyPort receipts, AuditPort audit, OutboxPort outbox,
                                 CommerceClock clock, PaymentGate global, @Value("${server.address:}") String address) {
        if (global.enabled() || global.realProvidersEnabled() || !global.enabledProviders().isEmpty()
                || !"127.0.0.1".equals(address)) {
            throw new IllegalStateException("local sandbox requires loopback and a closed payment gate");
        }
        this.jdbc = jdbc;
        this.receipts = receipts;
        this.audit = audit;
        this.clock = clock;
        this.store = new JdbcCommerceStore(jdbc,SCOPE);
        transactions = new TransactionTemplate(new DataSourceTransactionManager(jdbc.getDataSource()));
        byte[] local = new byte[32];
        new SecureRandom().nextBytes(local);
        provider = new SandboxPaymentProvider(new HmacPaymentSignatureVerifier(HexFormat.of().formatHex(local)));
        commerce = new CommerceApplicationService(store,new MaskedReceipts(receipts),audit,
                event -> {
                    if (!SCOPE.equals(event.tenantId())) throw unavailable();
                    outbox.append(event);
                    // Never leave simulated callbacks pending for an external relay.
                    if (jdbc.update("""
                            UPDATE commerce_outbox_event SET state='RECORDED', status='RECORDED', request_id=?, trace_id=?
                             WHERE tenant_id=? AND event_id=?
                            """,UUID.randomUUID().toString(),UUID.randomUUID().toString().replace("-",""),
                            SCOPE,event.eventId()) != 1) throw unavailable();
                },new PaymentProviderRegistry(List.of(provider)),new CommerceAccessPolicy(),PaymentGate.sandbox(),clock);
    }

    private record MaskedReceipts(IdempotencyPort delegate) implements IdempotencyPort {
        @Override public Optional<Record> find(String tenant, String subject, String operation, String key) {
            return delegate.find(tenant,subject,operation,key);
        }

        @Override public void save(Record record) {
            if (record.response() instanceof CommerceViews.ActivationCodeIssueView issue) {
                var safe = new CommerceViews.ActivationCodeIssueView(issue.batchRef(),null,issue.codeRef(),
                        issue.skuId(),issue.expiresAt());
                delegate.save(new Record(record.tenantId(),record.subjectId(),record.operation(),record.key(),
                        record.requestFingerprint(),safe,record.recordedAt()));
            } else delegate.save(record);
        }
    }

    private static CommercePrincipal participant(CommercePrincipal actor,boolean admin) {
        if (!actor.authenticated() || !actor.verified() || actor.servicePrincipal() || !"platform".equals(actor.tenantId())
                || !actor.has(admin ? "commerce:local:manage" : "commerce:local:practice")
                || actor.has(admin ? "commerce:local:practice" : "commerce:local:manage")) {
            throw CommerceException.forbidden("local sandbox permission required");
        }
        return new CommercePrincipal(SCOPE,actor.subjectId(),actor.permissions(),true,true,false);
    }

    public Map<String,Object> read(CommercePrincipal actor,boolean admin) {
        var owner = participant(actor,admin);
        return transactions.execute(tx -> {
            Instant now = clock.now();
            Map<String,Object> data = new LinkedHashMap<>();
            data.put("scope","LOCAL_SANDBOX_ONLY");
            store.findSku(SCOPE,SKU).filter(item -> item.status() == SkuStatus.ACTIVE).ifPresent(item -> {
                checkSku(item);
                data.put("sku",Map.of("skuId",SKU,"days",30,"amountMinor",item.amountMinor(),"currency",item.currency()));
            });
            if (admin) {
                data.put("orders",jdbc.query("""
                        SELECT order_id,status,amount_minor,currency,created_at FROM commerce_order
                         WHERE tenant_id=? AND sku_id=? ORDER BY created_at DESC,order_id LIMIT 100
                        """,(row,index) -> order(row.getString("order_id"),row.getString("status"),
                        row.getLong("amount_minor"),row.getString("currency"),row.getTimestamp("created_at").toInstant()),SCOPE,SKU));
                data.put("codes",jdbc.query("""
                        SELECT code_hash,status,expires_at FROM commerce_activation_code
                         WHERE tenant_id=? AND sku_id=? ORDER BY expires_at DESC,code_hash LIMIT 100
                        """,(row,index) -> {
                    Instant expires = row.getTimestamp("expires_at").toInstant();
                    String status = row.getString("status");
                    return Map.of("codeRef",row.getString("code_hash").substring(0,12),
                            "status","AVAILABLE".equals(status) && !expires.isAfter(now) ? "EXPIRED" : status,
                            "expiresAt",expires.toString());
                },SCOPE,SKU));
            } else {
                data.put("orders",commerce.listOrders(owner).stream().filter(row -> SKU.equals(row.skuId())).limit(100)
                        .map(row -> order(row.orderId(),row.status().name(),row.amountMinor(),row.currency(),row.createdAt())).toList());
                var grants = commerce.listEntitlements(owner).stream()
                        .filter(row -> SKU.equals(row.skuId()) && VIP.equals(row.entitlementCode())).toList();
                boolean active = grants.stream().anyMatch(row -> row.status() == EntitlementStatus.ACTIVE
                        && !row.activeFrom().isAfter(now) && row.expiresAt() != null && row.expiresAt().isAfter(now));
                data.put("vipActive",active);
                if (active) data.put("sampleLesson","LOCAL_MEETING");
                data.put("entitlements",grants.stream().limit(100).map(row -> {
                    if (row.expiresAt() == null) throw unavailable();
                    String status = row.status() == EntitlementStatus.ACTIVE && !row.expiresAt().isAfter(now)
                            ? "EXPIRED" : row.status().name();
                    return Map.of("entitlementId",row.entitlementId(),"sourceType",row.sourceType(),
                            "status",status,"expiresAt",row.expiresAt().toString());
                }).toList());
            }
            return data;
        });
    }

    private static Map<String,Object> order(String id,String status,long amount,String currency,Instant createdAt) {
        return Map.of("orderId",id,"status",status,"amountMinor",amount,"currency",currency,"createdAt",createdAt.toString());
    }

    public Map<String,Object> apply(CommercePrincipal actor,boolean admin,String key,Map<String,Object> request) {
        var owner = participant(actor,admin);
        if (key == null || key.length() < 16 || key.length() > 192 || key.isBlank()) throw invalid();
        if (request == null || !(request.get("action") instanceof String action)) throw invalid();
        if (admin != Set.of("PUBLISH","ISSUE","REVOKE","RECONCILE").contains(action)) {
            throw CommerceException.forbidden("sandbox command outside role");
        }
        String target = switch (action) {
            case "PUBLISH","ISSUE","CREATE" -> field(request,null,null);
            case "PAY","CANCEL","REFUND","RECONCILE" -> field(request,"orderId","ord_[a-f0-9-]{36}");
            case "REVOKE" -> field(request,"codeRef","[0-9a-f]{12}");
            case "REDEEM" -> field(request,"activationCode","EF-[A-F0-9]{36}");
            default -> throw invalid();
        };
        String safeKey = sha256(key);
        String fingerprint = sha256(action + "|" + target);
        return transactions.execute(tx -> {
            // A single local-only lock deliberately serializes this tiny shared fixture pool across processes.
            jdbc.queryForObject("SELECT lock_id FROM commerce_local_lock WHERE lock_id=1 FOR UPDATE",Integer.class);
            var existing = receipts.find(SCOPE,owner.subjectId(),RECEIPT,safeKey);
            if (existing.isPresent()) {
                if (!existing.get().requestFingerprint().equals(fingerprint)) {
                    throw CommerceException.conflict("IDEMPOTENCY_KEY_REUSED","another sandbox request used this key");
                }
                if (!(existing.get().response() instanceof Map<?,?> prior)) throw unavailable();
                var response = new LinkedHashMap<String,Object>();
                for (String name : List.of("action","ref","status","matched")) {
                    if (prior.containsKey(name)) response.put(name,prior.get(name));
                }
                response.put("replayed",true);
                return response;
            }
            var result = command(owner,action,target,safeKey);
            result.put("action",action);
            result.put("replayed",false);
            var stored = new LinkedHashMap<>(result);
            stored.remove("activationCode");
            receipts.save(new IdempotencyPort.Record(SCOPE,owner.subjectId(),RECEIPT,safeKey,fingerprint,stored,clock.now()));
            return result;
        });
    }

    private Map<String,Object> command(CommercePrincipal actor,String action,String target,String key) {
        if ("PUBLISH".equals(action)) {
            var previous = store.findSku(SCOPE,SKU);
            if (previous.isEmpty()) {
                commerce.registerSku(actor,new Sku(SCOPE,SKU,1,"Local synthetic membership",VIP,CURRENCY,
                        AMOUNT,SkuStatus.ACTIVE,clock.now()));
            } else checkSku(previous.get());
            return receipt(SKU,"ACTIVE");
        }
        checkSku(store.findSku(SCOPE,SKU).orElseThrow(() -> CommerceException.notFound("LOCAL_SKU_MISSING","publish the sample SKU first")));
        return switch (action) {
            case "ISSUE" -> {
                var issued = commerce.issueActivationCode(actor,
                        new CommerceCommands.IssueActivationCode(SKU,clock.now().plus(Duration.ofDays(7))),key);
                var result = receipt(issued.codeRef(),"AVAILABLE");
                result.put("activationCode",issued.code());
                yield result;
            }
            case "REVOKE" -> revoke(actor,target);
            case "REDEEM" -> {
                var redeemed = commerce.redeemActivationCode(actor,new RedeemActivationCode(target),key);
                limitGrant(actor,redeemed.entitlementId());
                yield receipt(redeemed.codeRef(),redeemed.state());
            }
            case "CREATE" -> {
                var created = commerce.createOrder(actor,new CreateOrder(SKU),key);
                yield receipt(created.orderId(),created.status().name());
            }
            case "PAY" -> pay(actor,target,key);
            case "CANCEL" -> {
                var cancelled = commerce.cancelOrder(actor,target,key);
                yield receipt(cancelled.orderId(),cancelled.status().name());
            }
            case "REFUND" -> refund(actor,target,key);
            case "RECONCILE" -> reconcile(actor,target);
            default -> throw invalid();
        };
    }

    private Map<String,Object> revoke(CommercePrincipal actor,String ref) {
        if (!actor.has("commerce:activation:write")) throw CommerceException.forbidden("activation permission required");
        var hashes = jdbc.queryForList("""
                SELECT code_hash FROM commerce_activation_code
                 WHERE tenant_id=? AND sku_id=? AND LEFT(code_hash,12)=? LIMIT 2
                """,String.class,SCOPE,SKU,ref);
        if (hashes.size()!=1) throw CommerceException.conflict("LOCAL_CODE_REF_AMBIGUOUS","missing or ambiguous code reference");
        var code = store.findActivationCode(SCOPE,hashes.getFirst()).orElseThrow(LocalCommerceSandbox::unavailable);
        if (!code.expiresAt().isAfter(clock.now())) throw CommerceException.conflict("ACTIVATION_CODE_EXPIRED","code expired");
        store.saveActivationCode(code.revoke(clock.now()));
        audit.append(new AuditPort.AuditRecord(UUID.randomUUID().toString(),SCOPE,actor.subjectId(),
                "commerce.activation_code.revoked","ACTIVATION_CODE",ref,"REVOKED",clock.now(),Map.of()));
        return receipt(ref,"REVOKED");
    }

    private Map<String,Object> pay(CommercePrincipal actor,String id,String key) {
        var order = commerce.getOrder(actor,id);
        if (!SKU.equals(order.skuId()) || order.status() != OrderStatus.CREATED) throw conflict();
        commerce.startPayment(actor,new StartPayment(id,CHANNEL),key);
        String event = "sim-pay-" + id;
        String payload = PaymentPayloads.payment(new PaymentCallback(event,id,CHANNEL,order.amountMinor(),
                order.currency(),"","","SUCCESS"));
        var settled = commerce.receivePaymentCallback(new PaymentCallback(event,id,CHANNEL,order.amountMinor(),
                order.currency(),payload,provider.sign(payload),"SUCCESS"));
        if (settled.orderStatus() != OrderStatus.PAID) throw conflict();
        limitGrant(actor,settled.entitlementId());
        return receipt(id,settled.orderStatus().name());
    }

    private Map<String,Object> refund(CommercePrincipal actor,String id,String key) {
        var order = commerce.getOrder(actor,id);
        if (!SKU.equals(order.skuId()) || order.status() != OrderStatus.PAID) throw conflict();
        var requested = commerce.requestRefund(actor,new RequestRefund(id,"LOCAL_TRIAL"),key);
        String event = "sim-refund-" + requested.refundId();
        String payload = PaymentPayloads.refund(new RefundCallback(event,requested.refundId(),CHANNEL,requested.amountMinor(),
                requested.currency(),"","","SUCCESS"));
        var settled = commerce.receiveRefundCallback(new RefundCallback(event,requested.refundId(),CHANNEL,
                requested.amountMinor(),requested.currency(),payload,provider.sign(payload),"SUCCESS"));
        if (settled.orderStatus() != OrderStatus.REFUNDED) throw conflict();
        return receipt(id,settled.orderStatus().name());
    }

    private void limitGrant(CommercePrincipal actor,String entitlementId) {
        var grant = store.listEntitlements(SCOPE,actor.subjectId()).stream()
                .filter(row -> row.entitlementId().equals(entitlementId) && SKU.equals(row.skuId())
                        && VIP.equals(row.entitlementCode()) && row.status() == EntitlementStatus.ACTIVE)
                .findFirst().orElseThrow(LocalCommerceSandbox::unavailable);
        if (jdbc.update("""
                UPDATE commerce_entitlement SET expires_at=? WHERE tenant_id=? AND subject_id=?
                  AND entitlement_id=? AND expires_at IS NULL
                """,Timestamp.from(grant.activeFrom().plus(Duration.ofDays(30))),SCOPE,
                actor.subjectId(),entitlementId) != 1) throw conflict();
    }

    private Map<String,Object> reconcile(CommercePrincipal actor,String id) {
        var report = commerce.reconcileOrder(actor,id);
        jdbc.update("""
                INSERT INTO commerce_reconciliation_record
                  (tenant_id,reconciliation_id,order_id,state,expected_amount_minor,paid_amount_minor,
                   refunded_amount_minor,entitlement_state,repair_required,checked_at)
                VALUES (?,?,?,?,?,?,?,?,?,?)
                """,SCOPE,UUID.randomUUID().toString(),id,report.state(),report.expectedAmountMinor(),
                report.paidAmountMinor(),report.refundedAmountMinor(),report.entitlementState(),
                report.repairRequired(),Timestamp.from(report.checkedAt()));
        var result = receipt(id,report.state());
        result.put("matched",!report.repairRequired());
        return result;
    }

    private static void checkSku(Sku sku) {
        if (!SKU.equals(sku.skuId()) || sku.status()!=SkuStatus.ACTIVE || !VIP.equals(sku.entitlementCode())
                || sku.version()!=1 || sku.amountMinor()!=AMOUNT || !CURRENCY.equals(sku.currency())) throw conflict();
    }

    private static String field(Map<String,Object> request,String name,String pattern) {
        if (name == null && request.size()==1) return "";
        if (name == null || request.size()!=2 || !(request.get(name) instanceof String value) || !value.matches(pattern)) {
            throw invalid();
        }
        return value;
    }

    private static Map<String,Object> receipt(String ref,String status) {
        Map<String,Object> result = new LinkedHashMap<>();
        result.put("ref",ref);
        result.put("status",status);
        return result;
    }

    private static String sha256(String value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private static CommerceException unavailable() {
        return CommerceException.unavailable("SANDBOX_UNAVAILABLE","local sandbox data unavailable");
    }
    private static CommerceException invalid() {
        return CommerceException.bad("SANDBOX_INVALID_COMMAND","invalid local sandbox command");
    }
    private static CommerceException conflict() {
        return CommerceException.conflict("SANDBOX_STATE_CHANGED","local sandbox state changed");
    }
}
