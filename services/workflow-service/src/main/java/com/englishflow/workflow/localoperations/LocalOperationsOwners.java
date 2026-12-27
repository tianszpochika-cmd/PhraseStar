package com.englishflow.workflow.localoperations;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

interface LocalOperationsOwners {
    String UUID_PATTERN = "[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}";
    List<String> HISTORY = List.of("FILE","TRIAGE","ISOLATE","ESCALATE","CLOSE");
    record Source(String caseId,String eventId,String traceId) {}
    record AuditJob(String jobId,Source source,String reviewDigest,Instant expiry) {}
    Source closed(String caseId,String bearer);
    Map<String,Object> report(AuditJob job,boolean read);

    static String digest(String value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException missing) { throw new IllegalStateException(missing); }
    }

    static ResponseStatusException problem(HttpStatus status) {
        return new ResponseStatusException(status,"local recovery operation rejected");
    }
}
