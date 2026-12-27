package com.englishflow.iam.adapter.mail;

import com.englishflow.iam.domain.AccountRecord;
import com.englishflow.iam.domain.AccountStatus;
import com.englishflow.iam.domain.IdempotencyService;
import com.englishflow.iam.domain.IamDecisionCode;
import com.englishflow.iam.domain.IamPolicyException;
import com.englishflow.iam.domain.PasswordResetDeliveryPort;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.Locale;
import java.util.UUID;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/** ADR-0038. This receipt is informational. No login or privilege consumes it. */
@Component
@Profile("local & local-real & !prod & !production")
@ConditionalOnProperty(name="iam.local.mailpit.enabled",havingValue="true")
public class LocalMailboxConfirmation {
    private final Clock clock;
    private final JdbcTemplate jdbc;
    private final LocalMailpitDelivery delivery;
    private final IdempotencyService bindings;
    private final SecureRandom random = new SecureRandom();

    public LocalMailboxConfirmation(Clock clock,JdbcTemplate jdbc,PasswordResetDeliveryPort delivery,
                                     IdempotencyService bindings) {
        if (!(delivery instanceof LocalMailpitDelivery local)) throw new IllegalStateException("Local mailbox required");
        this.clock=clock;
        this.jdbc=jdbc;
        this.delivery=local;
        this.bindings=bindings;
    }

    private record Current(String challenge,String binding,Instant issued,Instant expires,int failures,boolean verified) {
        String status(Instant now) {
            if (verified) return "VERIFIED";
            if (!now.isBefore(expires)) return "EXPIRED";
            if (failures>=5) return "LOCKED";
            return "SENT";
        }
    }

    private String destination(AccountRecord account) {
        if (account.status()!=AccountStatus.ACTIVE || !LocalMailpitDelivery.accepts(account.identifier())) {
            throw new IamPolicyException(IamDecisionCode.POLICY_PERMISSION_DENIED,"iam.mailbox.unavailable");
        }
        return bindings.fingerprint("local-mail-owner",account.principalId().toString(),account.identifier());
    }
    private Current current(String principal,String destination) {
        var rows=jdbc.query("""
                SELECT challenge_id,code_binding,issued_at,expires_at,failures,verified_at
                  FROM iam_local_mailbox_confirmation
                 WHERE principal_id=? AND destination_binding=?
                """,(r,n)->new Current(r.getString(1),r.getString(2),r.getTimestamp(3).toInstant(),
                        r.getTimestamp(4).toInstant(),r.getInt(5),r.getTimestamp(6)!=null),principal,destination);
        return rows.isEmpty()?null:rows.getFirst();
    }
    public String read(AccountRecord account) {
        var row=current(account.principalId().toString(),destination(account));
        return row==null?"NOT_STARTED":row.status(clock.instant());
    }
    private String bind(String id,String challenge,String code) {
        return bindings.fingerprint("local-mail-proof",id,challenge,code);
    }
    @Transactional(transactionManager="iamTransactionManager")
    public String change(AccountRecord account,boolean send,String code) {
        String id=account.principalId().toString();
        String address=destination(account);
        if (send ? code!=null : code==null || !code.matches("[0-9]{8}")) {
            throw new IamPolicyException(IamDecisionCode.INVALID_REQUEST,"iam.mailbox.invalid");
        }
        // Serialize first issuance as well as subsequent attempts across IAM instances.
        var live=jdbc.queryForList("""
                SELECT identifier FROM iam_account WHERE principal_id=? AND status='ACTIVE' FOR UPDATE
                """,String.class,id);
        if (live.size()!=1 || !live.getFirst().equals(account.identifier())) {
            throw new IamPolicyException(IamDecisionCode.POLICY_PERMISSION_DENIED,"iam.mailbox.unavailable");
        }
        Current row=current(id,address);
        Instant now=clock.instant();
        String state=row==null?"NOT_STARTED":row.status(now);
        if ("VERIFIED".equals(state)) return send?"VERIFIED":"ALREADY_USED";
        if ("LOCKED".equals(state)) return state;
        if (send) {
            if (row!=null && now.isBefore(row.issued.plusSeconds(60))) return "RATE_LIMITED";
            String value=String.format(Locale.ROOT,"%08d",random.nextInt(100000000));
            String challenge=UUID.randomUUID().toString();
            var expires=now.plusSeconds(600);
            var issued=Timestamp.from(now);
            var until=Timestamp.from(expires);
            String binding=bind(id,challenge,value);
            int count=jdbc.update("""
                    UPDATE iam_local_mailbox_confirmation
                       SET destination_binding=?,code_binding=?,challenge_id=?,issued_at=?,expires_at=?,failures=0,verified_at=NULL
                     WHERE principal_id=?
                    """,address,binding,challenge,issued,until,id);
            if (count==0) jdbc.update("""
                    INSERT INTO iam_local_mailbox_confirmation
                      (principal_id,destination_binding,code_binding,challenge_id,issued_at,expires_at,failures)
                    VALUES (?,?,?,?,?,?,0)
                    """,id,address,binding,challenge,issued,until);
            try { delivery.confirmation(account.identifier(),value,expires); }
            catch (IllegalStateException offline) {
                throw new IamPolicyException(IamDecisionCode.IAM_PERSISTENCE_UNAVAILABLE,"iam.mailbox.offline");
            }
            return "SENT";
        }
        if (!"SENT".equals(state)) return state;
        if (!MessageDigest.isEqual(bind(id,row.challenge,code).getBytes(StandardCharsets.US_ASCII),
                row.binding.getBytes(StandardCharsets.US_ASCII))) {
            jdbc.update("UPDATE iam_local_mailbox_confirmation SET failures=failures+1 WHERE principal_id=?",id);
            return row.failures+1>=5?"LOCKED":"REJECTED";
        }
        jdbc.update("UPDATE iam_local_mailbox_confirmation SET verified_at=?,code_binding=NULL WHERE principal_id=?",
                Timestamp.from(now),id);
        return "VERIFIED";
    }
}
