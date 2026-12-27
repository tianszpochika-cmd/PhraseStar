package com.englishflow.content.web;

import com.englishflow.content.domain.ContentActor;
import com.englishflow.content.domain.ContentItem;
import com.englishflow.content.domain.ContentOperationException;
import com.englishflow.content.domain.ContentPayloadHash;
import com.englishflow.content.domain.ContentRequestContext;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.time.Instant;
import java.util.HexFormat;
import javax.crypto.KeyGenerator;
import javax.crypto.Mac;
import javax.crypto.SecretKey;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.ObjectMapper;

/** Local editorial read only. Neither an answer-rules endpoint nor a new publication path. */
@RestController
@RequestMapping("/internal/v1/content/admin-commands/items/revisions")
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(prefix="content.persistence", name="mode", havingValue="jdbc")
public final class ContentItemRevisionController {
    private static final Set<String> EDITOR = Set.of("admin.content.read","admin.content.write","content:write");
    private static final Set<String> DETAILS = Set.of("options","answerIndex","explanation","explanationEn","translation",
            "cefr","difficulty","skill","authoringId","variantIds","evidenceBlockId","tags","answerRuleVersion",
            "acceptedAnswers","mediaAssetId","audioAssetId","language","referenceText","transcript","subtitleLines",
            "rule","commonError","lesson","example","counterExample","paragraphs","translations","questionType","promptText",
            "variantVersions","passageVersion",
            "wordBank","notes","sourceText","passage","passageId","hint","text","meaningCn","knowledgePoint");
    private static final Pattern KEY = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._:-]{0,127}");
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final VerifiedContentPrincipalFactory principals;
    private final SecretKey cursorKey;

    ContentItemRevisionController(JdbcTemplate jdbc,ObjectMapper mapper,VerifiedContentPrincipalFactory principals) {
        this.jdbc=jdbc;
        this.mapper=mapper;
        this.principals=principals;
        try {
            this.cursorKey=KeyGenerator.getInstance("HmacSHA256").generateKey();
        } catch (GeneralSecurityException unavailable) {
            throw new IllegalStateException("A private cursor signer is required",unavailable);
        }
    }

    @GetMapping
    public ResponseEntity<Map<String,Object>> revisions(Authentication auth,
            @RequestParam("packCode") String pack, @RequestParam("itemId") String id,
            @RequestParam(name="cursor", required=false) String cursor,
            @RequestParam(name="pageSize", required=false) Integer pageSize,
            @RequestHeader HttpHeaders headers) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(page(principals.from(auth),pack,id,cursor,pageSize,headers));
    }

    Map<String,Object> page(ContentActor actor, String pack, String id, String cursor, Integer pageSize,
                            HttpHeaders headers) {
        if (!"platform".equals(actor.tenantId()) || actor.servicePrincipal() || !actor.permissions().containsAll(EDITOR)) {
            throw ContentOperationException.forbidden("ITEM_HISTORY_DENIED","editor access is required");
        }
        int size=pageSize==null?20:pageSize;
        if (!KEY.matcher(pack).matches() || !KEY.matcher(id).matches() || ContentItem.isPhoneticsPack(pack)
                || size<1 || size>100 || cursor!=null && !cursor.matches("ir1[.][1-9][0-9]{0,15}[.][0-9a-f]{64}")) {
            throw ContentOperationException.badRequest("ITEM_HISTORY_INPUT","invalid history selection");
        }
        long before=cursor==null?Long.MAX_VALUE:Long.parseLong(cursor.substring(4,cursor.indexOf('.',4)));
        var records=jdbc.query("""
                SELECT c.item_id,c.pack_code,c.state_version AS current_version,
                       h.state_version,h.kind,h.availability,h.stem,h.fields_json,h.updated_at
                  FROM content_item c LEFT JOIN content_item_revision h
                    ON h.tenant_id=c.tenant_id AND h.pack_code=c.pack_code AND h.item_id=c.item_id
                   AND h.state_version < ? AND h.state_version <= c.state_version
                 WHERE c.tenant_id=? AND c.pack_code=? AND c.item_id=?
                 ORDER BY h.state_version DESC LIMIT ?
                """, (rs,n)->{
                    var data=new LinkedHashMap<String,Object>();
                    for(String key:List.of("item_id","pack_code","current_version","state_version","kind","availability","stem"))
                        data.put(key,rs.getObject(key));
                    data.put("fields_json",rs.getString("fields_json"));
                    data.put("updated_at",rs.getTimestamp("updated_at"));
                    return data;
                },before,actor.tenantId(),pack,id,size+1);
        if (records.isEmpty() || !pack.equals(records.getFirst().get("pack_code"))
                || !id.equals(records.getFirst().get("item_id"))) {
            throw ContentOperationException.notFound("ITEM_NOT_FOUND","item is unavailable");
        }
        long head=((Number)records.getFirst().get("current_version")).longValue();
        String scope=ContentPayloadHash.sha256(Map.of("tenant",actor.tenantId(),"editor",actor.subjectId(),
                "pack",pack,"item",id,"head",head,"size",size));
        if (cursor!=null && !cursor.equals(token(scope,before))) {
            throw ContentOperationException.conflict("ITEM_VERSION_CONFLICT","refresh the item before continuing");
        }
        var versions=new ArrayList<Map<String,Object>>();
        for (var entry:records.stream().limit(size).toList()) {
            if (entry.get("state_version")==null) continue;
            Object raw=entry.get("fields_json");
            Map<?,?> all;
            try {
                all=raw instanceof byte[] bytes?mapper.readValue(bytes,Map.class):mapper.readValue((String)raw,Map.class);
            } catch (Exception invalid) {
                throw ContentOperationException.unavailable("ITEM_REVISION_INVALID","stored revision is unavailable");
            }
            var fields=exposed(all);
            versions.add(Map.of("kind",entry.get("kind"),"availability",entry.get("availability"),
                    "stateVersion",entry.get("state_version"),"stem",entry.get("stem"),"fields",fields,
                    "withheld",fields.size()!=all.size(),"updatedAt",((java.sql.Timestamp)entry.get("updated_at")).toInstant()));
        }
        var result=new LinkedHashMap<String,Object>();
        result.put("itemId",id);
        result.put("packCode",pack);
        result.put("currentStateVersion",head);
        result.put("versions",versions);
        boolean more=records.size()>size;
        var meta=new LinkedHashMap<String,Object>();
        var fallback=ContentRequestContext.local();
        String requestId=headers.getFirst("X-Request-Id");
        String traceId=headers.getFirst("X-Trace-Id");
        meta.put("requestId",requestId!=null&&requestId.matches("[A-Za-z][A-Za-z0-9._-]{7,127}")?requestId:fallback.requestId());
        meta.put("traceId",traceId!=null&&traceId.matches("[a-f0-9]{32}")?traceId:fallback.traceId());
        meta.put("apiVersion","v1");
        meta.put("schemaVersion","1.0.0");
        meta.put("serverTime",Instant.now());
        meta.put("pageSize",size);
        meta.put("hasMore",more);
        meta.put("nextCursor",more?token(scope,((Number)versions.getLast().get("stateVersion")).longValue()):null);
        return Map.of("data",result,"meta",meta);
    }

    private String token(String scope,long before) {
        try {
            Mac signer=Mac.getInstance("HmacSHA256");
            signer.init(cursorKey);
            return "ir1."+before+"."+HexFormat.of().formatHex(signer.doFinal((scope+"."+before).getBytes(StandardCharsets.UTF_8)));
        } catch (GeneralSecurityException unavailable) {
            throw ContentOperationException.unavailable("ITEM_HISTORY_UNAVAILABLE","cursor unavailable");
        }
    }

    static Map<String,Object> exposed(Map<?,?> fields) {
        var safe=new LinkedHashMap<String,Object>();
        fields.forEach((name,value)->{
            if (name instanceof String key && DETAILS.contains(key)
                    && (scalar(value) || value instanceof List<?> list && list.size()<=100 &&
                        list.stream().allMatch(ContentItemRevisionController::scalar))) safe.put(key,value);
        });
        return safe;
    }

    static Map<String,Object> currentFields(ContentItem item, ContentActor actor) {
        if (actor.canEdit() || ContentItem.PHONETIC_KINDS.contains(item.kind())) return item.fields();
        var projection=exposed(item.fields());
        // Only the assigned editorial stage can check the answer of this
        // submitted row. No historical, sealed, or other private fields.
        boolean checking=item.availability()==com.englishflow.content.domain.ItemAvailability.IN_REVIEW
                && !actor.subjectId().equals(item.trail().submittedBy())
                && (item.firstReviewer()==null ? actor.canReviewFirst() :
                     actor.canReviewFinal() && !actor.subjectId().equals(item.firstReviewer()));
        if (!checking)projection.keySet().retainAll(Set.of("skill","tags","cefr","difficulty","authoringId",
                "lesson","questionType","language","variantIds","variantVersions","passageId","passageVersion"));
        return projection;
    }

    private static boolean scalar(Object value) {
        return value instanceof String s && s.length()<=4096 || value instanceof Boolean ||
                value instanceof Integer || value instanceof Long n && n>=-9007199254740991L && n<=9007199254740991L;
    }
}
