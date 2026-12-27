package com.englishflow.assessment.web;

import com.englishflow.assessment.adapter.jdbc.JdbcLocalGrammar;
import java.util.Map;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/internal/v1/assessment/local-grammar")
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name={"assessment.local.grammar.enabled","assessment.persistence.enabled"},havingValue="true")
public class LocalGrammarController {
    private final JdbcLocalGrammar grammar;
    public LocalGrammarController(JdbcLocalGrammar grammar) { this.grammar=grammar; }

    @GetMapping
    public ResponseEntity<Map<String,Object>> getLocalGrammarState(Authentication authentication) {
        String subject=AssessmentHttpPrincipals.require(authentication,"assessment.session.read").subject();
        return response(grammar.read(subject));
    }

    @PostMapping
    public ResponseEntity<Map<String,Object>> applyLocalGrammarCommand(Authentication authentication,
            @RequestBody(required=false) Map<String,Object> body,
            @RequestHeader(name="Idempotency-Key", required=false) String key) {
        String subject=AssessmentHttpPrincipals.require(authentication,"assessment.session.write").subject();
        return response(grammar.command(subject,key,body));
    }

    private static ResponseEntity<Map<String,Object>> response(Map<String,Object> data) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("data",data));
    }
}
