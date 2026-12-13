package com.englishflow.adminops.web;

import com.englishflow.adminops.domain.AdminOpsException;
import com.englishflow.adminops.domain.AdminPrincipal;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.Base64;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** Only the already-visible ticket id travels in this cursor. Bind the boundary to actor and route. */
@Component
final class TicketCursorCodec {
    private final byte[] secret;

    TicketCursorCodec(@Value("${admin-ops.audit-cursor-key:}") String key) {
        this.secret = key.getBytes(StandardCharsets.UTF_8);
    }

    String encode(AdminPrincipal actor, boolean all, String id) {
        if (secret.length < 32) {
            throw new AdminOpsException("SUPPORT_CURSOR_UNAVAILABLE", "ticket paging unavailable", 503, true);
        }
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret, "HmacSHA256"));
            String domain = String.join("\0", "support-v1", actor.tenantId(), actor.subjectId(),
                    Boolean.toString(all), id);
            return id + "_" + Base64.getUrlEncoder().withoutPadding()
                    .encodeToString(mac.doFinal(domain.getBytes(StandardCharsets.UTF_8)));
        } catch (GeneralSecurityException ex) {
            throw new IllegalStateException("ticket cursor unavailable", ex);
        }
    }

    String decode(AdminPrincipal actor, boolean all, String value) {
        if (value == null) return null;
        if (value.length() == 80 && value.charAt(36) == '_') {
            String id = value.substring(0, 36);
            if (MessageDigest.isEqual(value.getBytes(StandardCharsets.UTF_8),
                    encode(actor, all, id).getBytes(StandardCharsets.UTF_8))) return id;
        }
        throw AdminOpsException.invalid("SUPPORT_CURSOR_INVALID", "invalid ticket cursor");
    }
}
