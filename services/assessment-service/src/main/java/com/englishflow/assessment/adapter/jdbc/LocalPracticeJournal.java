package com.englishflow.assessment.adapter.jdbc;

import com.englishflow.assessment.domain.LocalPracticeSource;
import com.englishflow.assessment.domain.LocalSkillPhonetics;
import java.util.*;
import java.util.function.Function;
import java.util.function.Supplier;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

/** Invoked inside the existing per-owner revision and idempotency transaction.
 * Only an explicit WRITE_DRAFT can persist private text. No language activity
 * here unlocks a paper, creates a course completion or grants an award. */
final class LocalPracticeJournal {
    static final Set<String> COMMANDS=Set.of("LISTEN_SAVE","COURSE_DICTATION","SOUND_ANSWER",
            "WRITE_DRAFT","WRITE_CLEAR","WRITE_REVIEW");
    private static final Set<Integer> RATES=Set.of(50,75,100,125,150,200);
    private static final Pattern PRIVATE=Pattern.compile(
            "[<>@\\p{Cf}\\p{Cs}]|[\\p{Cc}&&[^\\r\\n]]|://|(?i:javascript:|data:|www\\.|bearer\\s|password|private.key|access.token|cookie:)|[0-9]{7}");
    private static final Set<String> RESULT_FIELDS=Set.of("activity","attemptId","completedAt","matched",
            "courseCode","courseVersion","exerciseIndex","pairId","side","promptId","promptPin","reflection");
    private static final Map<String,Set<String>> NOTES=Map.of(
            "LISTEN",Set.of("courseCode","courseVersion","exerciseIndex","positionMs","ratePct","favorite","updatedAt"),
            "SOUND",Set.of("pairId","side","attempts","misses","needsRetry","updatedAt"),
            "WRITING",Set.of("promptId","promptPin","draftText","updatedAt"));

    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final Function<String,LocalPracticeSource> sources;
    private final Supplier<LocalSkillPhonetics> sounds;

    LocalPracticeJournal(JdbcTemplate jdbc,ObjectMapper mapper,Function<String,LocalPracticeSource> sources,
                         Supplier<LocalSkillPhonetics> sounds) {
        this.jdbc=jdbc;
        this.mapper=mapper;
        this.sources=sources;
        this.sounds=sounds;
    }

    static Set<String> fields(String action) {
        return switch(action) {
            case "LISTEN_SAVE" -> Set.of("action","expectedRevision","courseCode","courseVersion","exerciseIndex",
                    "favorite","positionMs","ratePct");
            case "COURSE_DICTATION" -> Set.of("action","expectedRevision","courseCode","courseVersion","exerciseIndex","text");
            case "SOUND_ANSWER" -> Set.of("action","expectedRevision","pairId","side","phonemeId");
            case "WRITE_DRAFT" -> Set.of("action","expectedRevision","promptId","promptPin","draftText","savePrivateDraft");
            case "WRITE_CLEAR" -> Set.of("action","expectedRevision","promptId","promptPin");
            case "WRITE_REVIEW" -> Set.of("action","expectedRevision","promptId","promptPin","text","reflection");
            default -> throw invalid();
        };
    }

    static void validate(String action,Map<String,Object> input) {
        if(!input.keySet().equals(fields(action))) throw invalid();
        if(input.containsKey("courseCode")) {
            if(!(input.get("courseCode") instanceof String code) || !LocalPracticeSource.validCode(code)) throw invalid();
            number(input.get("courseVersion"),1,9007199254740991L);
        }
        if("LISTEN_SAVE".equals(action)) {
            number(input.get("positionMs"),0,120000);
            if(!RATES.contains((int)number(input.get("ratePct"),50,200)) || !(input.get("favorite") instanceof Boolean))
                throw invalid();
        }
        if("SOUND_ANSWER".equals(action)) {
            number(input.get("pairId"),1,1000000);
            number(input.get("phonemeId"),1,1000000);
            if(!Set.of("LEFT","RIGHT").contains(String.valueOf(input.get("side")))) throw invalid();
        }
        if(input.containsKey("promptId")) {
            number(input.get("promptId"),1,18);
            if(!(input.get("promptPin") instanceof String pin) || !pin.matches("[a-f0-9]{64}")) throw invalid();
        }
        if("WRITE_DRAFT".equals(action) && (!Boolean.TRUE.equals(input.get("savePrivateDraft"))
                || !(input.get("draftText") instanceof String text) || text.isBlank() || text.length()>1000
                || PRIVATE.matcher(text).find())) throw invalid();
    }

    Map<String,Object> view(String owner,String code) {
        if(code!=null && !LocalPracticeSource.validCode(code)) throw invalid();
        var source=sources.apply(code);
        var pins=new HashMap<String,Long>();
        source.courses().forEach(c->pins.put(c.courseCode(),c.courseVersion()));
        var bookmarks=new ArrayList<Map<String,Object>>();
        var drills=new ArrayList<Map<String,Object>>();
        var drafts=new ArrayList<Map<String,Object>>();
        jdbc.query("""
                SELECT note_kind,note_json FROM assessment_local_practice_note
                 WHERE tenant_id='platform' AND principal_id=? ORDER BY revision DESC
                """,(org.springframework.jdbc.core.RowCallbackHandler) row->{
            var kind=row.getString("note_kind");
            var value=object(row.getString("note_json"));
            if(!value.keySet().equals(NOTES.get(kind))) throw unavailable();
            switch(kind) {
                case "LISTEN" -> {
                    if(Objects.equals(pins.get(value.get("courseCode")),((Number)value.get("courseVersion")).longValue()))
                        bookmarks.add(value);
                }
                case "SOUND" -> drills.add(value);
                case "WRITING" -> drafts.add(value);
                default -> throw unavailable();
            }
        },owner);
        var recent=jdbc.query("""
                SELECT result_json FROM assessment_local_practice_result
                 WHERE tenant_id='platform' AND principal_id=? ORDER BY revision DESC LIMIT 20
                """,(row,n)->{
            var result=object(row.getString(1));
            if(!RESULT_FIELDS.containsAll(result.keySet()) || !(result.get("matched") instanceof Boolean)) throw unavailable();
            return result;
        },owner);
        if(bookmarks.size()>1200 || drills.size()>96 || drafts.size()>18) throw unavailable();
        return Map.of("source",source.view(),"bookmarks",bookmarks,"sounds",drills,"drafts",drafts,"recent",recent);
    }

    void apply(String owner,long revision,long now,String id,String action,Map<String,Object> input) {
        var result=new LinkedHashMap<String,Object>();
        result.put("activity",action);
        result.put("completedAt",now);
        result.put("attemptId",id);
        if ("COURSE_DICTATION".equals(action) || "LISTEN_SAVE".equals(action)) {
            String code=(String)input.get("courseCode");
            var course=sources.apply(code).course();
            int index=(int)number(input.get("exerciseIndex"),0,2);
            long version=number(input.get("courseVersion"),1,9007199254740991L);
            if(course==null || !course.courseCode().equals(code) || version!=course.courseVersion()) throw conflict();
            if("LISTEN_SAVE".equals(action)) {
                var entry=Map.of("courseCode",code,"courseVersion",version,"exerciseIndex",index,
                        "positionMs",input.get("positionMs"),"ratePct",input.get("ratePct"),
                        "favorite",input.get("favorite"),"updatedAt",now);
                note(owner,"LISTEN",code+":"+version+":"+index,revision,now,entry);
                return;
            }
            result.put("courseCode",code);
            result.put("courseVersion",version);
            result.put("exerciseIndex",index);
            result.put("matched",LocalPracticeSource.matches(List.of(course.segments().get(index).text()),(String)input.get("text")));
        } else if ("SOUND_ANSWER".equals(action)) {
            int pair=(int)number(input.get("pairId"),1,1000000);
            String side=(String)input.get("side");
            int selected=(int)number(input.get("phonemeId"),1,1000000);
            var drill=sounds.get().pairs().stream().filter(p->p.pairId()==pair).findFirst().orElseThrow(LocalPracticeJournal::invalid);
            if(selected!=drill.leftPhonemeId() && selected!=drill.rightPhonemeId()) throw invalid();
            boolean matched=selected==("LEFT".equals(side)?drill.leftPhonemeId():drill.rightPhonemeId());
            var key=pair+":"+side;
            var prior=jdbc.query("""
                    SELECT note_json FROM assessment_local_practice_note
                     WHERE tenant_id='platform' AND principal_id=? AND note_kind='SOUND' AND entry_key=? FOR UPDATE
                    """,(r,n)->object(r.getString(1)),owner,key);
            int attempts=prior.isEmpty()?0:((Number)prior.getFirst().get("attempts")).intValue();
            int misses=prior.isEmpty()?0:((Number)prior.getFirst().get("misses")).intValue();
            note(owner,"SOUND",key,revision,now,Map.of("pairId",pair,"side",side,"attempts",Math.incrementExact(attempts),
                    "misses",matched?misses:Math.incrementExact(misses),"needsRetry",!matched,"updatedAt",now));
            result.put("pairId",pair);
            result.put("side",side);
            result.put("matched",matched);
        } else {
            int promptId=(int)number(input.get("promptId"),1,18);
            String pin=(String)input.get("promptPin");
            String key=Integer.toString(promptId);
            // A withdrawn worksheet must never prevent deleting a private draft.
            if ("WRITE_CLEAR".equals(action)) {
                if(clear(owner,key,pin)!=1) throw conflict();
                return;
            }
            var prompt=sources.apply(null).writing().get(promptId-1);
            if(!pin.equals(prompt.promptPin())) throw conflict();
            if("WRITE_DRAFT".equals(action)) {
                note(owner,"WRITING",key,revision,now,Map.of("promptId",promptId,"promptPin",pin,
                        "draftText",input.get("draftText"),"updatedAt",now));
                return;
            }
            if(!"WRITE_REVIEW".equals(action)) throw invalid();
            result.put("promptId",promptId);
            result.put("promptPin",pin);
            result.put("matched",LocalPracticeSource.matches(prompt.references(),(String)input.get("text")));
            result.put("reflection",input.get("reflection"));
            clear(owner,key,pin);
        }
        jdbc.update("""
                INSERT INTO assessment_local_practice_result
                  (tenant_id,principal_id,attempt_id,revision,completed_ms,activity,result_json)
                VALUES('platform',?,?,?,?,?,?)
                """,owner,id,revision,now,action,mapper.writeValueAsString(result));
    }

    private void note(String owner,String kind,String key,long revision,long now,Map<String,?> value) {
        jdbc.update("""
                INSERT INTO assessment_local_practice_note
                  (tenant_id,principal_id,note_kind,entry_key,revision,updated_ms,note_json)
                VALUES('platform',?,?,?,?,?,?)
                ON DUPLICATE KEY UPDATE revision=VALUES(revision),updated_ms=VALUES(updated_ms),note_json=VALUES(note_json)
                """,owner,kind,key,revision,now,mapper.writeValueAsString(value));
    }

    private int clear(String owner,String key,String pin) {
        return jdbc.update("""
                DELETE FROM assessment_local_practice_note WHERE tenant_id='platform' AND principal_id=?
                 AND note_kind='WRITING' AND entry_key=? AND JSON_UNQUOTE(JSON_EXTRACT(note_json,'$.promptPin'))=?
                """,owner,key,pin);
    }
    private Map<String,Object> object(String json) {
        return mapper.readValue(json,new tools.jackson.core.type.TypeReference<LinkedHashMap<String,Object>>() {});
    }
    private static long number(Object value,long min,long max) {
        if(!(value instanceof Integer || value instanceof Long)) throw invalid();
        long n=((Number)value).longValue();
        if(n<min || n>max) throw invalid();
        return n;
    }
    private static ResponseStatusException invalid() {return new ResponseStatusException(HttpStatus.BAD_REQUEST);}
    private static ResponseStatusException conflict() {return new ResponseStatusException(HttpStatus.CONFLICT);}
    private static ResponseStatusException unavailable() {return new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);}
}
