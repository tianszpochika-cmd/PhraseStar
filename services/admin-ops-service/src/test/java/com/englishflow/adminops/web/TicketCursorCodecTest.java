package com.englishflow.adminops.web;

import com.englishflow.adminops.domain.AdminOpsException;
import com.englishflow.adminops.domain.AdminPrincipal;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class TicketCursorCodecTest {
    @Test
    void ticketCursorCannotChangeTenantActorScopeOrBoundary() {
        var codec = new TicketCursorCodec(UUID.randomUUID().toString());
        var user = AdminPrincipal.user("user", "tenant");
        String id = UUID.randomUUID().toString();
        var cursor = codec.encode(user, false, id);
        assertEquals(id, codec.decode(user, false, cursor));
        assertThrows(AdminOpsException.class, () -> codec.decode(user, true, cursor));
        assertThrows(AdminOpsException.class, () -> codec.decode(AdminPrincipal.user("user", "second"), false, cursor));
        assertThrows(AdminOpsException.class, () -> codec.decode(AdminPrincipal.user("other", "tenant"), false, cursor));
        assertThrows(AdminOpsException.class, () -> codec.decode(user, false, UUID.randomUUID() + cursor.substring(36)));
        assertThrows(AdminOpsException.class, () -> new TicketCursorCodec("").encode(user, false, id));
    }
}
