package com.englishflow.content.web;

import com.englishflow.content.domain.ContentActor;
import com.englishflow.content.domain.ContentIdempotencyKey;
import com.englishflow.content.domain.ContentOperationException;
import com.englishflow.content.domain.ContentPayloadHash;
import com.englishflow.content.port.ContentIdempotencyPort;
import java.util.Map;
import java.util.Set;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.ObjectMapper;
import static com.englishflow.content.web.LocalOutlineSources.*;

@Component
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(prefix="content.persistence",name="mode",havingValue="jdbc")
@ConditionalOnProperty(name={"content.curriculum.local.enabled","content.outline.local.enabled"},havingValue="true")
final class LocalOutlineEditions {
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final LocalOutlineSources sources;
    private final ContentIdempotencyPort idempotency;
    private final TransactionTemplate transaction;

    LocalOutlineEditions(JdbcTemplate jdbc,ObjectMapper mapper,LocalOutlineSources sources,
                         ContentIdempotencyPort idempotency,TransactionTemplate transaction) {
        this.jdbc=jdbc;
        this.mapper=mapper;
        this.sources=sources;
        this.idempotency=idempotency;
        this.transaction=transaction;
    }

    private record Head(int revision,int latest,int active) {}
    private record Edition(int version,String editor,String digest,String json,String status) {}

    Map<String,Object> workspace(ContentActor actor,Integer version) {
        requireActor(actor);
        return transaction.execute(tx -> {
            Head head=head(false);
            int selected=version==null ? head.latest : version;
            if (selected<0 || selected>head.latest) throw invalid();
            var current=sources.current();
            var book=selected==0 ? seed(current) : read(version(selected,head),current);
            var versions=jdbc.query("""
                    SELECT v.version_no,v.title,v.payload_hash,
                      (SELECT a.status FROM content_local_outline_action a WHERE a.version_no=v.version_no
                        ORDER BY a.revision DESC LIMIT 1) AS stage
                      FROM content_local_outline_version v ORDER BY v.version_no DESC LIMIT 50
                    """,(row,n) -> Map.of("version",row.getInt(1),"title",row.getString(2),
                            "digest",row.getString(3),"status",stage(row.getInt(1),head,row.getString(4))));
            return Map.of("revision",head.revision,"latest",head.latest,"active",head.active,"selected",selected,
                    "versions",versions,"book",book);
        });
    }

    Map<String,Object> learner(Integer version,String code) {
        if ((version==null)!=(code==null) || code!=null && !code.matches("lab[.]practice[.][a-z0-9._-]{1,100}")) throw invalid();
        return transaction.execute(tx -> {
            var head=head(false);
            if (head.active==0) throw unavailable();
            if (version!=null && version!=head.active) throw conflict();
            var selected=version(head.active,head);
            if (!"PUBLISHED".equals(selected.status)) throw unavailable();
            var current=sources.current();
            // Supplementary workbooks have their own live content version.
            // They do not modify the published chapters or their prerequisites.
            String lesson = code!=null && code.startsWith("lab.practice.workbook.") ? null : code;
            return shelf(read(selected,current),current,selected.version,lesson);
        });
    }

    Map<String,Object> command(ContentActor actor,String key,Map<String,Object> body) {
        requireActor(actor);
        if (body==null || !(body.get("action") instanceof String action) || key==null
                || key.isBlank() || key.length()<16 || key.length()>160) throw invalid();
        boolean allowed=switch(action) {
            case "SAVE","RESTORE","SUBMIT" -> actor.canEdit();
            case "APPROVE_FIRST" -> actor.canReviewFirst();
            case "APPROVE_FINAL" -> actor.canReviewFinal();
            case "REJECT" -> actor.canReviewFirst() || actor.canReviewFinal();
            case "PUBLISH","WITHDRAW","ROLLBACK" -> actor.canPublish();
            default -> throw invalid();
        };
        if (!allowed) throw denied();
        if (!body.keySet().equals(action.equals("SAVE") ? Set.of("action","version","expectedRevision","book")
                : Set.of("action","version","expectedRevision"))) throw invalid();
        int version=number(body.get("version")),revision=number(body.get("expectedRevision"));
        String author=ContentPayloadHash.sha256(Map.of("subject",actor.subjectId(),"scope","local-outline"));
        String fingerprint=ContentPayloadHash.sha256(body);
        return idempotency.executeMap("course-outline:" + author,
                new ContentIdempotencyKey(ContentPayloadHash.sha256(Map.of("key",key))),fingerprint,
                () -> apply(actor,author,action,version,revision,body.get("book"),fingerprint));
    }

    private Map<String,Object> apply(ContentActor actor,String author,String action,int target,int expected,
                                     Object raw,String fingerprint) {
        Head head=head(true);
        if (head.revision!=expected || target>head.latest) throw conflict();
        int latest=head.latest,active=head.active;
        String status,digest;
        if (action.equals("SAVE") || action.equals("RESTORE")) {
            boolean restore=action.equals("RESTORE");
            if (!restore && target!=latest || restore && target==0) throw conflict();
            var current=sources.current();
            var book=restore ? read(version(target,head),current) : validate(raw,current);
            String json=mapper.writeValueAsString(book);
            digest=ContentPayloadHash.sha256(book);
            jdbc.update("""
                    INSERT INTO content_local_outline_version
                     (version_no,parent_no,editor_hash,title,payload_hash,book_json) VALUES (?,?,?,?,?,?)
                    """,latest+1,target,author,book.get("title"),digest,json);
            target=++latest;
            status="DRAFT";
        } else {
            if (target==0) throw invalid();
            var edition=version(target,head);
            digest=edition.digest;
            // Withdrawal must remain available even if a source grant has expired.
            if (!action.equals("WITHDRAW") && !action.equals("REJECT")) read(edition,sources.current());
            if (action.equals("WITHDRAW")) {
                if (active!=target || !edition.status.equals("PUBLISHED")) throw conflict();
                status="WITHDRAWN";
                active=0;
            } else if (action.equals("ROLLBACK")) {
                if (!edition.status.equals("ARCHIVED") || active==target) throw conflict();
                independent(edition,author);
                status="PUBLISHED";
                active=target;
            } else {
                if (target!=latest) throw conflict();
                if (action.equals("SUBMIT")) {
                    if (!author.equals(edition.editor)) throw denied();
                    if (!edition.status.equals("DRAFT")) throw conflict();
                    status="SUBMITTED";
                } else {
                    independent(edition,author);
                    boolean first=edition.status.equals("SUBMITTED");
                    boolean last=edition.status.equals("FIRST_APPROVED");
                    if (action.equals("REJECT")) {
                        if (!first && !last) throw conflict();
                        if (first && !actor.canReviewFirst() || last && !actor.canReviewFinal()) throw denied();
                        status="REJECTED";
                    } else if (action.equals("APPROVE_FIRST") && first) status="FIRST_APPROVED";
                    else if (action.equals("APPROVE_FINAL") && last) status="FINAL_APPROVED";
                    else if (action.equals("PUBLISH") && edition.status.equals("FINAL_APPROVED")) {
                        status="PUBLISHED";
                        active=target;
                    } else throw conflict();
                }
            }
        }
        int revision=head.revision+1;
        jdbc.update("""
                INSERT INTO content_local_outline_action
                 (revision,version_no,active_version,actor_hash,operation,status,request_hash) VALUES (?,?,?,?,?,?,?)
                """,revision,target,active,author,action,status,fingerprint);
        jdbc.update("""
                UPDATE content_local_outline SET revision=?,latest_version=?,active_version=? WHERE tenant_id='platform'
                """,revision,latest,active);
        return Map.of("revision",revision,"active",active,"version",target,"status",status,"digest",digest);
    }

    private void independent(Edition edition,String actor) {
        if (actor.equals(edition.editor) || jdbc.queryForObject("""
                SELECT COUNT(*) FROM content_local_outline_action WHERE version_no=? AND actor_hash=?
                 AND operation IN ('APPROVE_FIRST','APPROVE_FINAL')
                """,Integer.class,edition.version,actor)!=0) throw denied();
    }

    private Map<String,Object> read(Edition edition,Map<String,Source> current) {
        var payload=validate(mapper.readValue(edition.json,Map.class),current);
        if (!edition.digest.equals(ContentPayloadHash.sha256(payload))) throw conflict();
        return payload;
    }

    private Head head(boolean lock) {
        return jdbc.queryForObject("SELECT revision,latest_version,active_version FROM content_local_outline "
                + "WHERE tenant_id='platform'" + (lock ? " FOR UPDATE" : ""),
                (row,n) -> new Head(row.getInt(1),row.getInt(2),row.getInt(3)));
    }

    private Edition version(int version,Head head) {
        return jdbc.query("""
                SELECT v.editor_hash,v.payload_hash,v.book_json,a.status
                  FROM content_local_outline_version v JOIN content_local_outline_action a ON a.version_no=v.version_no
                 WHERE v.version_no=? ORDER BY a.revision DESC LIMIT 1
                """,(row,n) -> new Edition(version,row.getString(1),row.getString(2),row.getString(3),
                stage(version,head,row.getString(4))),version).stream().findFirst().orElseThrow(LocalOutlineSources::unavailable);
    }

    private static String stage(int version,Head head,String status) {
        return version!=head.active && "PUBLISHED".equals(status) ? "ARCHIVED" : status;
    }

    private static int number(Object value) {
        if (value instanceof Integer n && n>=0) return n;
        if (value instanceof Long n && n>=0 && n<=Integer.MAX_VALUE) return n.intValue();
        throw invalid();
    }

    private static void requireActor(ContentActor actor) {
        if (actor==null || actor.servicePrincipal() || !"platform".equals(actor.tenantId())
                || !(actor.canEdit() || actor.canReviewFirst() || actor.canReviewFinal() || actor.canPublish())) throw denied();
    }
    private static ContentOperationException denied() {
        return ContentOperationException.forbidden("LOCAL_OUTLINE_FORBIDDEN","independent curriculum role required");
    }
}
