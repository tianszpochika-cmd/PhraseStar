package com.englishflow.notification.localreview;

import com.englishflow.notification.adapter.http.NotificationPrincipalResolver;
import com.englishflow.notification.domain.NotificationAccessPolicy;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.Map;
import java.util.Set;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/** Explicit opt-in for local review reminders. No change to global channel consent. */
@RestController
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name="local.review.reminders.enabled", havingValue="true")
@ConditionalOnProperty(prefix="notification.persistence", name="mode", havingValue="jdbc")
@RequestMapping("/internal/v1/notifications/local-review")
public class LocalReviewConsentController {
    private final JdbcTemplate jdbc;
    private final NotificationPrincipalResolver principals;
    private final NotificationAccessPolicy access;
    private final Set<String> owners;
    private LocalReviewRefreshService reminders;
    @Value("${local.review.srs.enabled:false}")
    private boolean srsEnabled;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    void setReminders(LocalReviewRefreshService reminders) { this.reminders = reminders; }

    public LocalReviewConsentController(JdbcTemplate jdbc, NotificationPrincipalResolver principals,
            NotificationAccessPolicy access, @Value("${LEARNING_REPAIR_CLOCK_DIRECTORY}") String directory)
            throws IOException {
        this.jdbc = jdbc;
        this.principals = principals;
        this.access = access;
        Path root = Path.of(directory).normalize();
        if (!root.isAbsolute() || root.getParent()==null || root.getParent().getFileName()==null
                || !".runtime".equals(root.getParent().getFileName().toString())
                || !root.getFileName().toString().matches("curriculum-clock-[a-f0-9]{12}")
                || !Files.isDirectory(root, LinkOption.NOFOLLOW_LINKS)
                || !Files.isDirectory(root.getParent(), LinkOption.NOFOLLOW_LINKS)) throw new IOException("invalid local directory");
        Path file = root.resolve("owners.txt");
        Path marker = root.resolve("repair-only.txt");
        if (!Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS) || Files.size(file)>160
                || !Files.isRegularFile(marker,LinkOption.NOFOLLOW_LINKS)
                || !"D0,D1,D7".equals(Files.readString(marker).trim())) throw new IOException("invalid synthetic run");
        var hashes = Files.readAllLines(file);
        owners = Set.copyOf(hashes);
        if (hashes.size()!=2 || owners.size()!=2 || owners.stream().anyMatch(hash -> !hash.matches("[a-f0-9]{64}"))) {
            throw new IOException("invalid local reminder owners");
        }
    }

    public boolean allowed(String subject) {
        try {
            return owners.contains(HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(subject.getBytes(StandardCharsets.UTF_8))));
        } catch (java.security.NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }

    @GetMapping("/consent")
    public Map<String,Object> get(Authentication authentication) {
        var owner = principals.require(authentication);
        access.requirePermission(owner,"notification.preference.read.self");
        if (!allowed(owner.principalId())) return response(false,false,0,false);
        var rows = jdbc.queryForList("""
                SELECT version_no, granted, include_srs FROM notification_local_review_consent
                 WHERE tenant_id=? AND principal_id=? ORDER BY version_no DESC LIMIT 1
                """,owner.tenantId(),owner.principalId());
        if (rows.isEmpty()) return response(true,false,0,false);
        return receipt(rows.getFirst(),false);
    }

    @PostMapping("/authorization")
    public LocalReviewWire.Consent authorize(org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken user,
            @RequestBody LocalReviewWire.Check check) {
        var owner=principals.require(user);
        access.requirePermission(owner,"notification.preference.read.self");
        if (reminders==null || !allowed(owner.principalId())) throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        return reminders.authorize(owner,check);
    }

    @PostMapping("/refresh")
    public Map<String,Object> refresh(org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken user,
            @RequestHeader("Idempotency-Key") String key, @RequestBody Map<String,Object> body) {
        var owner=principals.require(user);
        access.requirePermission(owner,"notification.preference.write.self");
        if (reminders==null || !allowed(owner.principalId())) throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        if (!key.matches("[a-zA-Z0-9][a-zA-Z0-9._:-]{15,127}") || !body.keySet().equals(Set.of("expectedConsentVersion"))
                || !(body.get("expectedConsentVersion") instanceof Integer version) || version<0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        }
        return reminders.refresh(owner,user,key,version);
    }

    @PutMapping("/consent")
    @Transactional
    public Map<String,Object> put(Authentication authentication,
            @RequestHeader("Idempotency-Key") String key, @RequestHeader("If-Match") String match,
            @RequestBody Map<String,Object> body) {
        var owner = principals.require(authentication);
        access.requirePermission(owner,"notification.preference.write.self");
        if (!allowed(owner.principalId())) throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        boolean includeSrs=Boolean.TRUE.equals(body.get("includeSrs"));
        if (!key.matches("[a-zA-Z0-9][a-zA-Z0-9._:-]{15,127}")
                || !(body.keySet().equals(Set.of("granted","expectedVersion"))
                   || body.keySet().equals(Set.of("granted","expectedVersion","includeSrs")) && body.get("includeSrs") instanceof Boolean)
                || !(body.get("granted") instanceof Boolean grant) || !(body.get("expectedVersion") instanceof Integer expected)
                || includeSrs && !grant
                || expected < 0 || expected == Integer.MAX_VALUE || !expected.toString().equals(match)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"invalid reminder choice");
        }
        if (includeSrs && (!srsEnabled || reminders==null)) throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        var previous = jdbc.queryForList("""
                SELECT version_no, granted, include_srs FROM notification_local_review_consent
                 WHERE tenant_id=? AND principal_id=? AND request_key=?
                """,owner.tenantId(),owner.principalId(),key);
        if (!previous.isEmpty()) {
            var row = previous.getFirst();
            if (granted(row.get("granted")) != grant || granted(row.get("include_srs"))!=includeSrs
                    || number(row.get("version_no")) != expected+1) throw conflict();
            return receipt(row,true);
        }
        var versions = jdbc.queryForList("""
                SELECT version_no FROM notification_local_review_consent
                 WHERE tenant_id=? AND principal_id=? ORDER BY version_no DESC LIMIT 1 FOR UPDATE
                """,Integer.class,owner.tenantId(),owner.principalId());
        if (expected.intValue() != (versions.isEmpty() ? 0 : versions.getFirst())) throw conflict();
        try {
            jdbc.update("""
                    INSERT INTO notification_local_review_consent
                        (tenant_id,principal_id,version_no,granted,request_key,accepted_at,include_srs)
                    VALUES (?,?,?,?,?,CURRENT_TIMESTAMP(6),?)
                    """,owner.tenantId(),owner.principalId(),expected+1,grant,key,includeSrs);
        } catch (DuplicateKeyException race) { throw conflict(); }
        if (!grant) jdbc.update("""
                UPDATE notification_local_review_delivery SET decision='DECLINED',updated_at=CURRENT_TIMESTAMP(6)
                 WHERE tenant_id=? AND principal_id=? AND decision='APPLIED'
                """,owner.tenantId(),owner.principalId());
        else if (!includeSrs) jdbc.update("""
                UPDATE notification_local_review_delivery SET decision='DECLINED',updated_at=CURRENT_TIMESTAMP(6)
                 WHERE tenant_id=? AND principal_id=? AND decision='APPLIED' AND notification_id LIKE 'lr-srs-%'
                """,owner.tenantId(),owner.principalId());
        return response(true,grant,expected+1,false,includeSrs);
    }

    private Map<String,Object> receipt(Map<String,Object> row,boolean replayed) {
        return response(true,granted(row.get("granted")),number(row.get("version_no")),replayed,granted(row.get("include_srs")));
    }

    private static boolean granted(Object value) {
        return Boolean.TRUE.equals(value) || value instanceof Number n && n.intValue()==1;
    }

    private static int number(Object value) { return ((Number)value).intValue(); }

    private Map<String,Object> response(boolean available,boolean granted,int version,boolean replayed) {
        return response(available,granted,version,replayed,false);
    }

    private Map<String,Object> response(boolean available,boolean granted,int version,boolean replayed,boolean includeSrs) {
        if (srsEnabled && available && reminders!=null) return Map.of("data",Map.of(
                "available",true,"granted",granted,"version",version,"replayed",replayed,
                "srsAvailable",true,"includeSrs",granted && includeSrs));
        return Map.of("data",Map.of("available",available,"granted",granted,"version",version,"replayed",replayed));
    }

    private static ResponseStatusException conflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT,"reminder consent changed");
    }
}
