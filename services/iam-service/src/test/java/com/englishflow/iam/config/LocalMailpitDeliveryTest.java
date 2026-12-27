package com.englishflow.iam.config;

import com.englishflow.iam.adapter.mail.LocalMailpitDelivery;
import com.englishflow.iam.domain.PasswordResetDelivery;
import com.englishflow.iam.domain.PrincipalId;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.springframework.mock.env.MockEnvironment;
import static org.junit.jupiter.api.Assertions.*;

class LocalMailpitDeliveryTest {
    @Test
    void localProfileAloneAndAllProductionMixesAreDeniedTheTestTransport() {
        var config = new IamRuntimeConfiguration();
        var env = new MockEnvironment();
        env.setActiveProfiles("local","local-real");
        assertFalse(config.passwordResetDeliveryPort(env) instanceof LocalMailpitDelivery);
        env.setProperty("iam.local.mailpit.enabled","true");
        assertInstanceOf(LocalMailpitDelivery.class,config.passwordResetDeliveryPort(env));
        for (var alone : new String[]{"local","local-real","test","prod","production"}) {
            env.setActiveProfiles(alone);
            assertFalse(config.passwordResetDeliveryPort(env) instanceof LocalMailpitDelivery);
        }
        env.setActiveProfiles("local","local-real","prod");
        assertFalse(config.passwordResetDeliveryPort(env) instanceof LocalMailpitDelivery);
        env.setActiveProfiles("local","local-real","production");
        assertFalse(config.passwordResetDeliveryPort(env) instanceof LocalMailpitDelivery);
    }

    private static PasswordResetDelivery fixture(String recipient, String code) {
        return new PasswordResetDelivery(UUID.randomUUID().toString(),PrincipalId.random(),recipient,
                code,Instant.now().plusSeconds(60));
    }

    @Test
    void rejectsRealAddressesAndHeaderInjectionBeforeOpeningTransport() {
        var port=new LocalMailpitDelivery();
        for (var address : new String[]{"sample@example.org","admin@local.invalid",
                "lab-mail-0000000000@local.invalid\r\nBcc: other@local.invalid"}) {
            assertThrows(IllegalArgumentException.class,()->port.deliver(fixture(address,"a".repeat(64))));
        }
        assertThrows(IllegalArgumentException.class,
                ()->port.deliver(fixture("lab-mail-0000000000@local.invalid","x\r\n.\r\n")));
    }

    @Test
    @EnabledIfSystemProperty(named="iam.mailpit.integration",matches="true")
    void acceptsSyntheticMailOnTheRegisteredLoopbackPort() {
        new LocalMailpitDelivery().deliver(fixture("lab-mail-check-0000000000@local.invalid","x".repeat(64)));
    }
}
